export type PointBalanceResponse = {
  availablePoints: number;
};

/** The rewarded ad unit to load for this offer; the app picks its platform's id. Null with the dev verifier. */
export type AdRewardAdUnitIds = {
  android: string | null;
  ios: string | null;
};

export type AdRewardOfferResponse = {
  uuid: string;
  rewardPoints: number;
  dailyLimit: number;
  remainingToday: number;
  adUnitIds: AdRewardAdUnitIds;
};

export type AdRewardOfferListResponse = {
  offers: AdRewardOfferResponse[];
};

export type AdRewardClaimStartResponse = {
  claimUuid: string;
  offerUuid: string;
  /** Recorded on the claim and paid as promised, even if the offer is edited before completion. */
  rewardPoints: number;
  adUnitIds: AdRewardAdUnitIds;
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
