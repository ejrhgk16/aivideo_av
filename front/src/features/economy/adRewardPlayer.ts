export type AdRewardShowResult = 'earned' | 'dismissed';

/**
 * How a rewarded ad is shown.
 * - `sdk`: Google Mobile Ads rewarded ad (native dev/production builds). Points come from AdMob SSV.
 * - `simulated`: development-only 5-second screen; the development backend grants on completion.
 */
export type AdRewardPlayer =
  | { kind: 'sdk'; show(ssv: { userId: string; customData: string }): Promise<AdRewardShowResult> }
  | { kind: 'simulated'; seconds: number };

export const SIMULATED_AD_SECONDS = 5;

/** Web has no ad SDK: the simulation exists only in development builds and production web hides ads. */
export function getAdRewardPlayer(): AdRewardPlayer | null {
  return __DEV__ ? { kind: 'simulated', seconds: SIMULATED_AD_SECONDS } : null;
}
