import { useCallback, useEffect, useRef, useState } from 'react';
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

/**
 * Rewarded-ad flow: start a claim, show the ad, complete the claim and apply the new balance.
 * `active` loads the offers; `available` is false when this build cannot show ads (production web, no SDK).
 */
export function useAdReward(active: boolean) {
  const { user, isRestoring, sessionVersion, isCurrentSession, setPoints } = useUser();
  const player = getAdRewardPlayer();
  const key = `${user?.uuid ?? ''}:${sessionVersion}`;
  const [offersState, setOffersState] = useState<OffersState | null>(null);
  const [phase, setPhase] = useState<AdRewardPhase>('idle');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const run = useRef(0);
  const pendingClaim = useRef<{ claimUuid: string; run: number; version: number } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; run.current += 1; };
  }, []);

  const enabled = active && player !== null && user !== null && !isRestoring;
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setOffersState({ key, status: 'loading', offers: [] });
    getAdRewardOffers().then(
      (result) => { if (current) setOffersState({ key, status: 'loaded', offers: result.offers }); },
      () => { if (current) setOffersState({ key, status: 'error', offers: [] }); },
    );
    return () => { current = false; };
  }, [enabled, key]);

  // Account or session changes abandon any running flow.
  useEffect(() => {
    run.current += 1;
    pendingClaim.current = null;
    setPhase('idle');
    setError(null);
  }, [key]);

  const visibleOffers = offersState?.key === key ? offersState : null;
  const offers = visibleOffers?.offers ?? [];
  const offer = offers.find((item) => item.remainingToday > 0) ?? offers[0] ?? null;

  const isCurrentRun = (id: number, version: number) => mounted.current && run.current === id && isCurrentSession(version);

  const complete = useCallback(async (claimUuid: string, id: number, version: number, offerUuid: string) => {
    setPhase('verifying');
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await completeAdRewardClaim(claimUuid);
        if (!isCurrentRun(id, version)) return;
        setPoints(result.availablePoints);
        setOffersState((state) => state && {
          ...state,
          offers: state.offers.map((item) => item.uuid === offerUuid
            ? { ...item, remainingToday: Math.max(0, item.remainingToday - 1) } : item),
        });
        setPhase('idle');
        return;
      } catch (caught) {
        if (!isCurrentRun(id, version)) return;
        const waitingForSsv = caught instanceof ApiError && caught.errorCode === 'AD_REWARD_NOT_VERIFIED';
        if (!waitingForSsv || attempt >= VERIFY_ATTEMPTS) {
          setError(caught);
          setPhase('idle');
          return;
        }
        await wait(VERIFY_INTERVAL_MS);
        if (!isCurrentRun(id, version)) return;
      }
    }
  }, [setPoints, isCurrentSession]);

  const watch = useCallback(async () => {
    if (!player || !offer || offer.remainingToday <= 0 || phase !== 'idle') return;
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
      const result = await player.show(claim.ssv);
      if (!isCurrentRun(id, version)) return;
      if (result !== 'earned') {
        setPhase('idle');
        return;
      }
      await complete(claim.claimUuid, id, version, offer.uuid);
    } catch (caught) {
      if (!isCurrentRun(id, version)) return;
      setError(caught);
      setPhase('idle');
    }
  }, [player, offer, phase, sessionVersion, complete]);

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

  const cancel = useCallback(() => {
    if (!simulating) return;
    run.current += 1;
    pendingClaim.current = null;
    setPhase('idle');
  }, [simulating]);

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
