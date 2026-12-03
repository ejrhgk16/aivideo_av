export type PointBalanceResponse = {
  availablePoints: number;
};

export type AdRewardOfferResponse = {
  uuid: string;
  rewardPoints: number;
  dailyLimit: number;
  remainingToday: number;
};

export type AdRewardOfferListResponse = {
  offers: AdRewardOfferResponse[];
};

export type AdRewardClaimStartResponse = {
  claimUuid: string;
  offerUuid: string;
  rewardPoints: number;
  expiresAt: string;
  /** Pass to the ad SDK as server-side verification options. */
  ssv: { userId: string; customData: string };
};

export type AdRewardClaimCompleteResponse = {
  claimUuid: string;
  status: 'COMPLETED';
  rewardPoints: number;
  availablePoints: number;
};

export type AdMobSsvCallbackResponse = {
  result: 'GRANTED' | 'ALREADY_GRANTED' | 'ACKNOWLEDGED';
};
