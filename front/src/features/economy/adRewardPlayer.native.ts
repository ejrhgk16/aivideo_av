import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { SIMULATED_AD_SECONDS, type AdRewardPlayer, type AdRewardShowResult } from './adRewardPlayer';

export type { AdRewardPlayer, AdRewardShowResult } from './adRewardPlayer';

type GoogleMobileAds = typeof import('react-native-google-mobile-ads');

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

function createSdkPlayer(ads: GoogleMobileAds, unitId: string): AdRewardPlayer {
  let initialized: Promise<unknown> | null = null;
  return {
    kind: 'sdk',
    async show(ssv) {
      initialized ??= ads.default().initialize();
      await initialized;
      return new Promise<AdRewardShowResult>((resolve, reject) => {
        const ad = ads.RewardedAd.createForAdRequest(unitId, { serverSideVerificationOptions: ssv });
        let earned = false;
        const unsubscribe = [
          ad.addAdEventListener(ads.RewardedAdEventType.LOADED, () => { void ad.show(); }),
          ad.addAdEventListener(ads.RewardedAdEventType.EARNED_REWARD, () => { earned = true; }),
          ad.addAdEventListener(ads.AdEventType.CLOSED, () => {
            unsubscribe.forEach((remove) => remove());
            resolve(earned ? 'earned' : 'dismissed');
          }),
          ad.addAdEventListener(ads.AdEventType.ERROR, (error) => {
            unsubscribe.forEach((remove) => remove());
            reject(error);
          }),
        ];
        ad.load();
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
