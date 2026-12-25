export type EpisodePurchaseResponse = {
  episodeUuid: string;
  entitlementUuid: string | null;
  chargedPoints: number;
  availablePoints: number;
};

export type PointTransactionType =
  | 'PURCHASE'
  | 'AD_REWARD'
  | 'EPISODE_UNLOCK'
  | 'ADMIN_ADJUSTMENT'
  | 'REFUND';

export type PointHistoryItem = {
  uuid: string;
  transactionType: PointTransactionType;
  amount: number;
  balanceAfter: number;
  createdAt: string;
  episode: { dramaTitle: string; episodeNumber: number } | null;
};

export type PointHistoryPage = {
  items: PointHistoryItem[];
  page: number;
  hasNext: boolean;
};

export type PointBalanceResponse = {
  availablePoints: number;
};

/** 보상마다 서버가 정한 플랫폼별 보상형 광고 단위. SSV는 이 단위의 콜백만 지급한다. */
export type AdRewardAdUnitIds = { android: string | null; ios: string | null };

export type AdRewardOffer = {
  uuid: string;
  rewardPoints: number;
  dailyLimit: number;
  remainingToday: number;
  adUnitIds?: AdRewardAdUnitIds;
};

export type AdRewardOfferList = {
  offers: AdRewardOffer[];
};

export type AdRewardClaimStart = {
  claimUuid: string;
  offerUuid: string;
  rewardPoints: number;
  adUnitIds?: AdRewardAdUnitIds;
  expiresAt: string;
  ssv: { userId: string; customData: string };
};

export type AdRewardClaimComplete = {
  claimUuid: string;
  status: 'COMPLETED';
  rewardPoints: number;
  availablePoints: number;
};
