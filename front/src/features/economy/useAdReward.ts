import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { ApiError } from '@/common/http/api';
import { useUser } from '@/features/user/UserProvider';
import { getAdRewardPlayer } from './adRewardPlayer';
import { completeAdRewardClaim, getAdRewardOffers, startAdRewardClaim, type AdRewardOffer } from './adRewards';

export type AdRewardPhase = 'idle' | 'starting' | 'watching' | 'verifying';

/** AdMob SSV usually reaches the server within seconds of the ad closing. */
const VERIFY_ATTEMPTS = 6;
const VERIFY_INTERVAL_MS = 2000;

type OffersState = { key: string; status: 'loading' | 'loaded' | 'error'; offers: AdRewardOffer[] };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function hasUnitForThisPlatform(offer: AdRewardOffer): boolean {
  if (!offer.adUnitIds || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return true;
  const own = Platform.OS === 'ios' ? offer.adUnitIds.ios : offer.adUnitIds.android;
  const other = Platform.OS === 'ios' ? offer.adUnitIds.android : offer.adUnitIds.ios;
  return Boolean(own?.trim()) || !other?.trim();
}

/**
 * Rewarded-ad flow: start a claim, show the ad, complete the claim and apply the new balance.
 * `active` loads the offers; `available` is false when this build cannot show ads (production web, no SDK).
 */
export function useAdReward(active: boolean, onAccessError?: (error: unknown) => boolean) {
  const { user, isRestoring, sessionVersion, isCurrentSession, setPoints } = useUser();
  const player = getAdRewardPlayer();
  const key = `${user?.uuid ?? ''}:${sessionVersion}`;
  const [offersState, setOffersState] = useState<OffersState | null>(null);
  const [phase, setPhase] = useState<AdRewardPhase>('idle');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const run = useRef(0);
  const activeAd = useRef<AbortController | null>(null);
  const verification = useRef<ReturnType<typeof completeAdRewardClaim> | null>(null);
  const pendingClaim = useRef<{ claimUuid: string; run: number; version: number } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current += 1;
      activeAd.current?.abort();
      activeAd.current = null;
    };
  }, []);

  const enabled = active && player !== null && user !== null && !isRestoring;
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setOffersState({ key, status: 'loading', offers: [] });
    getAdRewardOffers().then(
      (result) => { if (current) setOffersState({ key, status: 'loaded', offers: result.offers }); },
      (error) => {
        if (current && !onAccessError?.(error)) setOffersState({ key, status: 'error', offers: [] });
      },
    );
    return () => { current = false; };
  }, [enabled, key, onAccessError]);

  const cancel = useCallback(() => {
    const pending = verification.current;
    verification.current = null;
    run.current += 1;
    activeAd.current?.abort();
    activeAd.current = null;
    pendingClaim.current = null;
    setPhase('idle');
    setError(null);
    return pending;
  }, []);

  // A hidden dialog or changed account cannot complete the previous claim.
  useEffect(() => { cancel(); }, [key, enabled, cancel]);

  const visibleOffers = offersState?.key === key ? offersState : null;
  // SDK 광고는 보상의 이 플랫폼 단위로 봐야 SSV가 통과한다. 다른 플랫폼에만 단위가 있는 보상은 고르지 않는다.
  // 양쪽 다 비었거나 단위가 없는 보상은 빌드 단위로 보여 주도록 그대로 둔다.
  const offers = (visibleOffers?.offers ?? []).filter((item) => player?.kind !== 'sdk' || hasUnitForThisPlatform(item));
  const offer = offers.find((item) => item.remainingToday > 0) ?? offers[0] ?? null;

  const isCurrentRun = (id: number, version: number) => mounted.current && run.current === id && isCurrentSession(version);

  const complete = useCallback(async (claimUuid: string, id: number, version: number, offerUuid: string) => {
    setPhase('verifying');
    for (let attempt = 1; ; attempt += 1) {
      try {
        const request = completeAdRewardClaim(claimUuid);
        verification.current = request;
        const result = await request;
        if (!isCurrentRun(id, version)) return;
        verification.current = null;
        setPoints(result.availablePoints);
        setOffersState((state) => state && {
          ...state,
          offers: state.offers.map((item) => item.uuid === offerUuid
            ? { ...item, remainingToday: Math.max(0, item.remainingToday - 1) } : item),
        });
        setPhase('idle');
        activeAd.current = null;
        return;
      } catch (caught) {
        if (!isCurrentRun(id, version)) return;
        verification.current = null;
        const waitingForSsv = caught instanceof ApiError && caught.errorCode === 'AD_REWARD_NOT_VERIFIED';
        if (!waitingForSsv || attempt >= VERIFY_ATTEMPTS) {
          if (!onAccessError?.(caught)) setError(caught);
          setPhase('idle');
          activeAd.current = null;
          return;
        }
        await wait(VERIFY_INTERVAL_MS);
        if (!isCurrentRun(id, version)) return;
      }
    }
  }, [setPoints, isCurrentSession, onAccessError]);

  const watch = useCallback(async () => {
    if (!enabled || !player || !offer || offer.remainingToday <= 0 || activeAd.current) return;
    const controller = new AbortController();
    activeAd.current = controller;
    const id = ++run.current;
    const version = sessionVersion;
    setError(null);
    setPhase('starting');
    try {
      const claim = await startAdRewardClaim(offer.uuid);
      if (!isCurrentRun(id, version)) return;
      if (player.kind === 'simulated') {
        pendingClaim.current = { claimUuid: claim.claimUuid, run: id, version };
        setSecondsLeft(player.seconds);
        setPhase('watching');
        return;
      }
      setPhase('watching');
      const result = await player.show(claim.ssv, controller.signal, claim.adUnitIds ?? offer.adUnitIds ?? null);
      if (!isCurrentRun(id, version)) return;
      if (result !== 'earned') {
        activeAd.current = null;
        setPhase('idle');
        return;
      }
      await complete(claim.claimUuid, id, version, offer.uuid);
    } catch (caught) {
      if (!isCurrentRun(id, version)) return;
      activeAd.current = null;
      if (!onAccessError?.(caught)) setError(caught);
      setPhase('idle');
    }
  }, [enabled, player, offer, sessionVersion, complete, onAccessError]);

  // The simulated ad counts down and completes by itself; closing it early grants nothing.
  const simulating = phase === 'watching' && player?.kind === 'simulated';
  useEffect(() => {
    if (!simulating) return;
    const timer = setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [simulating]);
  useEffect(() => {
    const claim = pendingClaim.current;
    if (!simulating || secondsLeft > 0 || !claim || !offer) return;
    pendingClaim.current = null;
    void complete(claim.claimUuid, claim.run, claim.version, offer.uuid);
  }, [simulating, secondsLeft, offer, complete]);

  return {
    /** This build can show rewarded ads to a signed-in user. */
    available: player !== null && user !== null,
    simulated: player?.kind === 'simulated',
    status: visibleOffers?.status ?? (enabled ? 'loading' : null),
    offer,
    canWatch: player !== null && offer !== null && offer.remainingToday > 0,
    phase,
    secondsLeft,
    simulatedSeconds: player?.kind === 'simulated' ? player.seconds : 0,
    error,
    watch,
    cancel,
  };
}

export type AdReward = ReturnType<typeof useAdReward>;

/** Button copy while the flow runs; `null` when idle. */
export function adRewardBusyLabel(ad: AdReward): string | null {
  if (ad.phase === 'starting') return '광고 준비 중…';
  if (ad.phase === 'watching') return ad.simulated ? `광고 ${ad.secondsLeft}초 남음` : '광고 보는 중…';
  if (ad.phase === 'verifying') return '포인트 받는 중…';
  return null;
}
