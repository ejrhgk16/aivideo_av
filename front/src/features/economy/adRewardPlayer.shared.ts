import type { AdRewardAdUnitIds } from './economyResponses';

export type AdRewardShowResult = 'earned' | 'dismissed';

export type AdRewardPlayer =
  | {
    kind: 'sdk';
    /** `adUnitIds`의 현재 플랫폼 단위를 쓰고, 없으면 빌드에 설정된 단위를 쓴다. */
    show(ssv: { userId: string; customData: string }, signal?: AbortSignal, adUnitIds?: AdRewardAdUnitIds | null): Promise<AdRewardShowResult>;
  }
  | { kind: 'simulated'; seconds: number };

export const SIMULATED_AD_SECONDS = 5;
