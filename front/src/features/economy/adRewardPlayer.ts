import { SIMULATED_AD_SECONDS, type AdRewardPlayer } from './adRewardPlayer.shared';
export type { AdRewardPlayer, AdRewardShowResult } from './adRewardPlayer.shared';
export { SIMULATED_AD_SECONDS } from './adRewardPlayer.shared';

/** Web has no ad SDK: the simulation exists only in development builds and production web hides ads. */
export function getAdRewardPlayer(): AdRewardPlayer | null {
  return __DEV__ ? { kind: 'simulated', seconds: SIMULATED_AD_SECONDS } : null;
}
