import { apiRequest } from '../user/sessionClient';
import type {
  AdRewardClaimComplete,
  AdRewardClaimStart,
  AdRewardOfferList,
  PointBalanceResponse,
} from './economyResponses';

export type { AdRewardClaimComplete, AdRewardClaimStart, AdRewardOffer, AdRewardOfferList } from './economyResponses';

export function getPointBalance(): Promise<PointBalanceResponse> {
  return apiRequest<PointBalanceResponse>('/me/points', { auth: 'required' });
}

export function getAdRewardOffers(): Promise<AdRewardOfferList> {
  return apiRequest<AdRewardOfferList>('/me/ad-rewards', { auth: 'required' });
}

export function startAdRewardClaim(offerUuid: string): Promise<AdRewardClaimStart> {
  return apiRequest<AdRewardClaimStart>(
    `/me/ad-rewards/${encodeURIComponent(offerUuid)}/claims`,
    { auth: 'required', method: 'POST' },
  );
}

export function completeAdRewardClaim(claimUuid: string): Promise<AdRewardClaimComplete> {
  return apiRequest<AdRewardClaimComplete>(
    `/me/ad-rewards/claims/${encodeURIComponent(claimUuid)}/complete`,
    { auth: 'required', method: 'POST' },
  );
}
