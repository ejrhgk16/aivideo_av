import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { SIMULATED_AD_SECONDS, type AdRewardPlayer, type AdRewardShowResult } from './adRewardPlayer.shared';

export type { AdRewardPlayer, AdRewardShowResult } from './adRewardPlayer.shared';

type GoogleMobileAds = typeof import('react-native-google-mobile-ads');

const LOAD_OR_SHOW_TIMEOUT_MS = 20_000;
const OPEN_AD_TIMEOUT_MS = 5 * 60_000;

let cached: AdRewardPlayer | null | undefined;

function configuredUnitId(ads: GoogleMobileAds): string | null {
  const configured = Platform.OS === 'ios'
    ? process.env.EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS
    : process.env.EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID;
  // Development builds always use Google's test unit unless a unit is configured explicitly.
  return configured || (__DEV__ ? ads.TestIds.REWARDED : null);
}

function loadSdk(): GoogleMobileAds | null {
  // Expo Go does not contain the native module; requiring it there throws.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  try {
    return require('react-native-google-mobile-ads') as GoogleMobileAds;
  } catch {
    return null;
  }
}

function createSdkPlayer(ads: GoogleMobileAds, configuredUnit: string): AdRewardPlayer {
  let initialized: Promise<unknown> | null = null;
  const ios = Platform.OS === 'ios';
  return {
    kind: 'sdk',
    show(ssv, signal, adUnitIds) {
      // 서버가 보상마다 정한 단위가 우선이다. 다른 단위로 본 광고의 SSV는 서버가 거절한다.
      const rewardUnit = (ios ? adUnitIds?.ios : adUnitIds?.android)?.trim();
      const unitId = rewardUnit || configuredUnit;
      return new Promise<AdRewardShowResult>((resolve, reject) => {
        let settled = false;
        let earned = false;
        let awaitingInit: Promise<unknown> | null = null;
        const unsubscribe: (() => void)[] = [];
        let timeout: ReturnType<typeof setTimeout>;
        const finish = (result: AdRewardShowResult | 'failed', error?: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          signal?.removeEventListener('abort', dismiss);
          unsubscribe.forEach((remove) => remove());
          if (awaitingInit && initialized === awaitingInit) initialized = null;
          if (result === 'failed') reject(error);
          else resolve(result);
        };
        const dismiss = () => finish('dismissed');
        const fail = (error: unknown) => finish('failed', error);
        const armTimeout = (ms: number) => {
          if (settled) return;
          clearTimeout(timeout);
          timeout = setTimeout(() => fail(new Error('The rewarded ad timed out.')), ms);
        };

        if (signal?.aborted) return dismiss();
        signal?.addEventListener('abort', dismiss);
        armTimeout(LOAD_OR_SHOW_TIMEOUT_MS);
        const load = async () => {
          initialized ??= ads.default().initialize();
          awaitingInit = initialized;
          await awaitingInit;
          awaitingInit = null;
          if (settled) return;
          const ad = ads.RewardedAd.createForAdRequest(unitId, { serverSideVerificationOptions: ssv });
          unsubscribe.push(ad.addAdEventListener(ads.RewardedAdEventType.LOADED, () => {
            if (settled) return;
            armTimeout(LOAD_OR_SHOW_TIMEOUT_MS);
            void Promise.resolve().then(() => { if (!settled) return ad.show(); }).catch(fail);
          }));
          // Once fullscreen playback starts, allow the whole ad to play before the missing-close fallback.
          unsubscribe.push(ad.addAdEventListener(ads.AdEventType.OPENED, () => armTimeout(OPEN_AD_TIMEOUT_MS)));
          unsubscribe.push(ad.addAdEventListener(ads.RewardedAdEventType.EARNED_REWARD, () => { earned = true; }));
          unsubscribe.push(ad.addAdEventListener(ads.AdEventType.CLOSED, () => finish(earned ? 'earned' : 'dismissed')));
          unsubscribe.push(ad.addAdEventListener(ads.AdEventType.ERROR, fail));
          ad.load();
        };
        void load().catch(fail);
      });
    },
  };
}

/** Native: the Google Mobile Ads SDK when available; otherwise the simulation in development and no ads in production. */
export function getAdRewardPlayer(): AdRewardPlayer | null {
  if (cached !== undefined) return cached;
  const ads = loadSdk();
  const unitId = ads ? configuredUnitId(ads) : null;
  cached = ads && unitId ? createSdkPlayer(ads, unitId)
    : __DEV__ ? { kind: 'simulated', seconds: SIMULATED_AD_SECONDS } : null;
  return cached;
}
