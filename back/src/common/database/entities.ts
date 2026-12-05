export * from '../../identity/entities/index.js';
export * from '../../content/entities/index.js';
export * from '../../programming/entities/index.js';
export * from '../../playback/entities/index.js';
export * from '../../economy/entities/index.js';
export * from '../../analytics/entities/index.js';

import {
  AuthSession,
  GuardianConsentChange,
  RefreshToken,
  User,
  UserPreference,
  UserSocialAccount,
  UserTermsAgreement,
} from '../../identity/entities/index.js';
import {
  Drama,
  DramaGenre,
  ContentImage,
  ContentVideo,
  Episode,
  EpisodeSubtitle,
  Genre,
  ProductionCompany,
} from '../../content/entities/index.js';
import {
  CollectionDrama,
  ContentCollection,
} from '../../programming/entities/index.js';
import {
  UserPreviewFeedState,
  UserSavedVideo,
  UserWatchProgress,
} from '../../playback/entities/index.js';
import {
  AdRewardClaim,
  AdRewardOffer,
  AdRewardOfferChange,
  EpisodeEntitlement,
  PointProduct,
  PointPurchaseOrder,
  PointTransaction,
  Wallet,
} from '../../economy/entities/index.js';
import {
  EpisodeDailyReach,
  EpisodeDailyStat,
  PlaybackSession,
} from '../../analytics/entities/index.js';

export const aiDramaEntities = [
  User,
  UserPreference,
  AuthSession,
  RefreshToken,
  UserSocialAccount,
  UserTermsAgreement,
  GuardianConsentChange,
  ProductionCompany,
  Drama,
  Genre,
  DramaGenre,
  ContentImage,
  Episode,
  ContentVideo,
  EpisodeSubtitle,
  ContentCollection,
  CollectionDrama,
  UserPreviewFeedState,
  UserSavedVideo,
  UserWatchProgress,
  AdRewardClaim,
  AdRewardOffer,
  AdRewardOfferChange,
  EpisodeEntitlement,
  PointProduct,
  PointPurchaseOrder,
  PointTransaction,
  Wallet,
  PlaybackSession,
  EpisodeDailyStat,
  EpisodeDailyReach,
];
