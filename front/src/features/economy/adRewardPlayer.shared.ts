export type AdRewardShowResult = 'earned' | 'dismissed';

export type AdRewardPlayer =
  | { kind: 'sdk'; show(ssv: { userId: string; customData: string }, signal?: AbortSignal): Promise<AdRewardShowResult> }
  | { kind: 'simulated'; seconds: number };

export const SIMULATED_AD_SECONDS = 5;
