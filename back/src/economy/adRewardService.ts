import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { User } from '../identity/entities/index.js';
import { assertPaidFeatureAllowed } from '../identity/guardianConsent.js';
import {
  AdRewardClaim,
  AdRewardOffer,
  PointTransaction,
  Wallet,
} from './entities/index.js';
import type {
  AdMobSsvCallbackResponse,
  AdRewardClaimCompleteResponse,
  AdRewardClaimStartResponse,
  AdRewardOfferListResponse,
} from './adRewardResponses.js';
import {
  AD_REWARD_VERIFIER,
  AdMobSsvVerifier,
  hashAdRewardUserId,
  type AdRewardVerifier,
} from './adRewardVerifier.js';
import {
  AdRewardClaimExpiredException,
  AdRewardClaimNotFoundException,
  AdRewardClaimRejectedException,
  AdRewardDailyLimitExceededException,
  AdRewardNotVerifiedException,
  AdRewardOfferNotFoundException,
  AdRewardSsvRejectedException,
  GuardianConsentRequiredException,
  OnboardingRequiredException,
  PointUserNotFoundException,
  PointWalletNotFoundException,
} from '../common/error/error.customExceptions.js';

/** A started claim must be completed (client) or verified (SSV) within this window. */
export const AD_REWARD_CLAIM_TTL_MS = 30 * 60 * 1000;
/** start reuses an open claim only while this much time is left, so a whole ad still fits before it expires. */
export const AD_REWARD_CLAIM_REUSE_MIN_REMAINING_MS = 5 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** Korean calendar date used for the daily limit. */
export function kstDate(now: Date): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function claimExpiresAt(startedAt: Date): Date {
  return new Date(startedAt.getTime() + AD_REWARD_CLAIM_TTL_MS);
}

export type CompletionSource =
  | { kind: 'client'; clientCompletionGrants: boolean }
  | {
      kind: 'ssv';
      providerEventId: string;
      rewardAmount: number;
      providerEventUsedElsewhere: boolean;
      /** False when the callback's ad unit is not one of the offer's units, or the offer has none. */
      adUnitMatchesOffer?: boolean;
    };

/** AdMob sends only the numeric part of `ca-app-pub-…/1234567890` as `ad_unit`. */
export function adUnitKey(adUnitId: string): string {
  const trimmed = adUnitId.trim();
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

export function offerAdUnitKeys(offer: {
  adUnitIdAndroid: string | null;
  adUnitIdIos: string | null;
}): string[] {
  return [offer.adUnitIdAndroid, offer.adUnitIdIos]
    .filter((id): id is string => !!id && !!id.trim())
    .map(adUnitKey);
}

/** The amount promised when the claim started; rows from before reward_points existed fall back to the offer. */
export function promisedRewardPoints(
  claim: { rewardPoints: number | null },
  offer: { rewardPoints: number },
): number {
  return claim.rewardPoints ?? offer.rewardPoints;
}

export type CompletionDecision =
  | 'GRANT'
  | 'ALREADY_COMPLETED'
  | 'NOT_VERIFIED'
  | 'EXPIRED'
  | 'DAILY_LIMIT'
  | 'CLAIM_CLOSED'
  | 'EVENT_REUSED'
  | 'REWARD_MISMATCH'
  | 'GUARDIAN_CONSENT_REQUIRED'
  | 'ONBOARDING_REQUIRED';

/** Pure completion rule; the caller holds the wallet lock so `completedToday` is stable. */
export function decideCompletion(input: {
  claim: { status: string; startedAt: Date; providerEventId: string | null };
  rewardPoints: number;
  dailyLimit: number;
  completedToday: number;
  now: Date;
  source: CompletionSource;
}): CompletionDecision {
  const { claim, source } = input;
  if (claim.status === 'COMPLETED') {
    // A repeated delivery of the same AdMob event is idempotent; any other event cannot reuse the claim.
    return source.kind === 'ssv' &&
      claim.providerEventId !== source.providerEventId
      ? 'CLAIM_CLOSED'
      : 'ALREADY_COMPLETED';
  }
  if (claim.status !== 'STARTED') return 'CLAIM_CLOSED';
  if (source.kind === 'ssv' && source.providerEventUsedElsewhere)
    return 'EVENT_REUSED';
  if (input.now.getTime() > claimExpiresAt(claim.startedAt).getTime())
    return 'EXPIRED';
  if (source.kind === 'client' && !source.clientCompletionGrants)
    return 'NOT_VERIFIED';
  if (
    source.kind === 'ssv' &&
    (source.rewardAmount !== input.rewardPoints ||
      source.adUnitMatchesOffer === false)
  )
    return 'REWARD_MISMATCH';
  if (input.completedToday >= input.dailyLimit) return 'DAILY_LIMIT';
  return 'GRANT';
}

type CompletionResult = {
  decision: CompletionDecision;
  claimUuid: string;
  rewardPoints: number;
  availablePoints: number;
};

function paidFeatureBlock(
  user: User,
  now: Date,
): 'GUARDIAN_CONSENT_REQUIRED' | 'ONBOARDING_REQUIRED' | null {
  try {
    assertPaidFeatureAllowed(user, now);
    return null;
  } catch (error) {
    if (error instanceof GuardianConsentRequiredException) return 'GUARDIAN_CONSENT_REQUIRED';
    if (error instanceof OnboardingRequiredException) return 'ONBOARDING_REQUIRED';
    throw error;
  }
}

function dateOnly(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString().slice(0, 10);
}

@Injectable()
export class AdRewardService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(AD_REWARD_VERIFIER) private readonly verifier: AdRewardVerifier,
    private readonly adMob: AdMobSsvVerifier,
  ) {}

  async listOffers(
    userUuid: string,
    now = new Date(),
  ): Promise<AdRewardOfferListResponse> {
    const user = await this.findUser(this.dataSource.manager, userUuid);
    const rows = await this.dataSource
      .createQueryBuilder()
      .from(AdRewardOffer, 'offer')
      .leftJoin(
        AdRewardClaim,
        'claim',
        'claim.adRewardOfferId = offer.id AND claim.userId = :userId ' +
          'AND claim.rewardDateKst = :today AND claim.status = :completed',
        { userId: user.id, today: kstDate(now), completed: 'COMPLETED' },
      )
      .select('offer.uuid', 'uuid')
      .addSelect('offer.rewardPoints', 'rewardPoints')
      .addSelect('offer.dailyLimit', 'dailyLimit')
      .addSelect('offer.adUnitIdAndroid', 'adUnitIdAndroid')
      .addSelect('offer.adUnitIdIos', 'adUnitIdIos')
      .addSelect('COUNT(claim.id)', 'completedToday')
      .where('offer.isActive = :active', { active: true })
      .andWhere(this.offerHasAdUnitSql('offer'))
      .groupBy('offer.id')
      .orderBy('offer.id', 'ASC')
      .getRawMany<{
        uuid: string;
        rewardPoints: number | string;
        dailyLimit: number | string;
        adUnitIdAndroid: string | null;
        adUnitIdIos: string | null;
        completedToday: number | string;
      }>();
    return {
      offers: rows.map((row) => ({
        uuid: row.uuid,
        rewardPoints: Number(row.rewardPoints),
        dailyLimit: Number(row.dailyLimit),
        remainingToday: Math.max(
          0,
          Number(row.dailyLimit) - Number(row.completedToday),
        ),
        adUnitIds: { android: row.adUnitIdAndroid, ios: row.adUnitIdIos },
      })),
    };
  }

  async startClaim(
    userUuid: string,
    offerUuid: string,
    now = new Date(),
  ): Promise<AdRewardClaimStartResponse> {
    // The user row lock serializes one user's starts (other instances included), so two taps cannot both find no open
    // claim and insert two. Grant paths lock wallet then claim and only read users, so this adds no lock cycle.
    return this.dataSource.transaction('READ COMMITTED', (manager) =>
      this.startClaimLocked(manager, userUuid, offerUuid, now),
    );
  }

  private async startClaimLocked(
    manager: EntityManager,
    userUuid: string,
    offerUuid: string,
    now: Date,
  ): Promise<AdRewardClaimStartResponse> {
    const user = await this.findUser(manager, userUuid, true);
    assertPaidFeatureAllowed(user, now);
    const offer = await manager
      .getRepository(AdRewardOffer)
      .createQueryBuilder('offer')
      .where('offer.uuid = :offerUuid AND offer.isActive = :active', {
        offerUuid,
        active: true,
      })
      .andWhere(this.offerHasAdUnitSql('offer'))
      .getOne();
    if (!offer) throw new AdRewardOfferNotFoundException();
    const today = kstDate(now);
    if (
      (await this.countCompleted(manager, user.id, offer.id, today)) >=
      offer.dailyLimit
    ) {
      throw new AdRewardDailyLimitExceededException();
    }
    // At most one open (STARTED, unexpired, today's) claim per user and offer: starting again hands back that claim
    // with the amount it promised, so a retried or doubled tap cannot stack claims, and an AdMob callback for the
    // ad already shown still finds its claim.
    const open = await manager
      .getRepository(AdRewardClaim)
      .createQueryBuilder('claim')
      .where('claim.userId = :userId AND claim.adRewardOfferId = :offerId', {
        userId: user.id,
        offerId: offer.id,
      })
      .andWhere('claim.status = :status AND claim.rewardDateKst = :today', {
        status: 'STARTED',
        today,
      })
      .andWhere('claim.startedAt > :openSince', {
        openSince: new Date(
          now.getTime() -
            (AD_REWARD_CLAIM_TTL_MS - AD_REWARD_CLAIM_REUSE_MIN_REMAINING_MS),
        ),
      })
      // Once the app reported completion, that claim belongs to the ad already shown (its SSV may still be on the way).
      .andWhere('claim.clientReportedAt IS NULL')
      .orderBy('claim.startedAt', 'DESC')
      .getOne();
    if (open) {
      return {
        claimUuid: open.uuid,
        offerUuid: offer.uuid,
        rewardPoints: promisedRewardPoints(open, offer),
        adUnitIds: { android: offer.adUnitIdAndroid, ios: offer.adUnitIdIos },
        expiresAt: claimExpiresAt(open.startedAt).toISOString(),
        ssv: { userId: hashAdRewardUserId(user.uuid), customData: open.uuid },
      };
    }
    const claimUuid = randomUUID();
    await manager.getRepository(AdRewardClaim).insert({
      uuid: claimUuid,
      userId: user.id,
      adRewardOfferId: offer.id,
      status: 'STARTED',
      rewardDateKst: today,
      rewardPoints: offer.rewardPoints,
      startedAt: now,
    });
    return {
      claimUuid,
      offerUuid: offer.uuid,
      rewardPoints: offer.rewardPoints,
      adUnitIds: { android: offer.adUnitIdAndroid, ios: offer.adUnitIdIos },
      expiresAt: claimExpiresAt(now).toISOString(),
      ssv: { userId: hashAdRewardUserId(user.uuid), customData: claimUuid },
    };
  }

  async completeClaim(
    userUuid: string,
    claimUuid: string,
  ): Promise<AdRewardClaimCompleteResponse> {
    const owner = await this.findClaimOwner(claimUuid);
    if (!owner || owner.userUuid !== userUuid)
      throw new AdRewardClaimNotFoundException();
    const result = await this.complete(owner.claimId, owner.userId, {
      kind: 'client',
      clientCompletionGrants: this.verifier.clientCompletionGrants,
    });
    switch (result.decision) {
      case 'GRANT':
      case 'ALREADY_COMPLETED':
        return {
          claimUuid: result.claimUuid,
          status: 'COMPLETED',
          rewardPoints: result.rewardPoints,
          availablePoints: result.availablePoints,
        };
      case 'NOT_VERIFIED':
        throw new AdRewardNotVerifiedException();
      case 'EXPIRED':
        throw new AdRewardClaimExpiredException();
      case 'DAILY_LIMIT':
        throw new AdRewardDailyLimitExceededException();
      case 'GUARDIAN_CONSENT_REQUIRED':
        throw new GuardianConsentRequiredException();
      case 'ONBOARDING_REQUIRED':
        throw new OnboardingRequiredException();
      default:
        throw new AdRewardClaimRejectedException();
    }
  }

  async handleAdMobCallback(
    rawQuery: string,
  ): Promise<AdMobSsvCallbackResponse> {
    const event = await this.adMob.verifyCallback(rawQuery);
    if (event.claimUuid === null) return { result: 'ACKNOWLEDGED' };
    const providerEventId = `admob:${event.transactionId}`;
    if (providerEventId.length > 200)
      throw new AdRewardSsvRejectedException('transaction_id_too_long');
    const owner = await this.findClaimOwner(event.claimUuid);
    if (!owner) throw new AdRewardSsvRejectedException('unknown_claim');
    if (event.userIdHash !== hashAdRewardUserId(owner.userUuid)) {
      throw new AdRewardSsvRejectedException('user_mismatch');
    }
    const result = await this.complete(owner.claimId, owner.userId, {
      kind: 'ssv',
      providerEventId,
      rewardAmount: event.rewardAmount,
      providerEventUsedElsewhere: false,
      adUnit: event.adUnit,
    });
    if (result.decision === 'GRANT') return { result: 'GRANTED' };
    if (result.decision === 'ALREADY_COMPLETED')
      return { result: 'ALREADY_GRANTED' };
    throw new AdRewardSsvRejectedException(result.decision.toLowerCase());
  }

  private async complete(
    claimId: number,
    userId: number,
    source: CompletionSource | (Extract<CompletionSource, { kind: 'ssv' }> & { adUnit: string }),
  ): Promise<CompletionResult> {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      // Wallet first, then claim: every grant path takes the locks in this order.
      const wallet = await manager
        .getRepository(Wallet)
        .createQueryBuilder('wallet')
        .where('wallet.userId = :userId', { userId })
        .setLock('pessimistic_write')
        .getOne();
      if (!wallet) throw new PointWalletNotFoundException();
      const claim = await manager
        .getRepository(AdRewardClaim)
        .createQueryBuilder('claim')
        .where('claim.id = :claimId', { claimId })
        .setLock('pessimistic_write')
        .getOneOrFail();
      const offer = await manager
        .getRepository(AdRewardOffer)
        .createQueryBuilder('offer')
        .where('offer.id = :offerId', { offerId: claim.adRewardOfferId })
        .getOneOrFail();
      const rewardPoints = promisedRewardPoints(claim, offer);
      const now = new Date();
      if (
        source.kind === 'client' &&
        claim.status === 'STARTED' &&
        !claim.clientReportedAt
      ) {
        // Recorded whatever the decision below: start must not hand this claim to the next ad.
        await manager
          .getRepository(AdRewardClaim)
          .update({ id: claim.id }, { clientReportedAt: now, updatedAt: now });
        claim.clientReportedAt = now;
      }
      const user = await manager
        .getRepository(User)
        .createQueryBuilder('user')
        .where('user.id = :userId', { userId })
        .getOneOrFail();
      const blocked = paidFeatureBlock(user, now);
      if (blocked && claim.status !== 'COMPLETED') {
        // The claim stays STARTED (only clientReportedAt may be set), so it can still be paid once consent is granted in time.
        return {
          decision: blocked,
          claimUuid: claim.uuid,
          rewardPoints,
          availablePoints: wallet.availablePoints,
        };
      }
      const rewardDate = dateOnly(claim.rewardDateKst);
      const completedToday = await this.countCompleted(
        manager,
        userId,
        offer.id,
        rewardDate,
      );
      const unitKeys = offerAdUnitKeys(offer);
      const resolvedSource: CompletionSource =
        source.kind === 'ssv'
          ? {
              kind: 'ssv',
              providerEventId: source.providerEventId,
              rewardAmount: source.rewardAmount,
              // An offer with no unit (or blank ones) can never match: any unit's callback would otherwise pass.
              adUnitMatchesOffer:
                'adUnit' in source
                  ? unitKeys.includes(adUnitKey(source.adUnit))
                  : undefined,
              providerEventUsedElsewhere: await manager
                .getRepository(AdRewardClaim)
                .createQueryBuilder('other')
                .where(
                  'other.providerEventId = :eventId AND other.id <> :claimId',
                  { eventId: source.providerEventId, claimId },
                )
                .getExists(),
            }
          : source;
      const decision = decideCompletion({
        claim,
        rewardPoints,
        dailyLimit: offer.dailyLimit,
        completedToday,
        now,
        source: resolvedSource,
      });
      const result = {
        decision,
        claimUuid: claim.uuid,
        rewardPoints,
        availablePoints: wallet.availablePoints,
      };

      const rejectClaim =
        decision === 'DAILY_LIMIT' ||
        decision === 'REWARD_MISMATCH' ||
        (decision === 'EXPIRED' && source.kind === 'ssv');
      if (rejectClaim) {
        await manager
          .getRepository(AdRewardClaim)
          .update({ id: claim.id }, { status: 'REJECTED', updatedAt: now });
      }
      if (decision !== 'GRANT') return result;

      const availablePoints = wallet.availablePoints + rewardPoints;
      const transactions = manager.getRepository(PointTransaction);
      const transaction = await transactions.save(
        transactions.create({
          uuid: randomUUID(),
          walletUserId: userId,
          transactionType: 'AD_REWARD',
          amount: rewardPoints,
          balanceAfter: availablePoints,
          // Unique per claim: even a lock bug cannot write a second reward for the same claim.
          idempotencyKey: `ad-reward:${claim.uuid}`,
          memo: null,
        }),
      );
      await manager
        .getRepository(Wallet)
        .update({ userId }, { availablePoints, updatedAt: now });
      await manager.getRepository(AdRewardClaim).update(
        { id: claim.id },
        {
          status: 'COMPLETED',
          completedAt: now,
          rewardTransactionId: String(transaction.id),
          providerEventId:
            source.kind === 'ssv' ? source.providerEventId : null,
          updatedAt: now,
        },
      );
      return { ...result, availablePoints };
    });
  }

  /** With AdMob only offers linked to an ad unit can be paid; the dev verifier needs no unit. */
  private offerHasAdUnitSql(alias: string): string {
    return this.verifier.clientCompletionGrants
      ? '1 = 1'
      : `(NULLIF(TRIM(${alias}.adUnitIdAndroid), '') IS NOT NULL OR NULLIF(TRIM(${alias}.adUnitIdIos), '') IS NOT NULL)`;
  }

  private async findUser(
    manager: EntityManager,
    userUuid: string,
    lock = false,
  ): Promise<User> {
    const query = manager
      .getRepository(User)
      .createQueryBuilder('user')
      .where('user.uuid = :userUuid', { userUuid });
    const user = await (lock ? query.setLock('pessimistic_write') : query).getOne();
    if (!user) throw new PointUserNotFoundException();
    return user;
  }

  private async findClaimOwner(claimUuid: string) {
    const row = await this.dataSource
      .createQueryBuilder()
      .from(AdRewardClaim, 'claim')
      .innerJoin(User, 'appUser', 'appUser.id = claim.userId')
      .select('claim.id', 'claimId')
      .addSelect('appUser.id', 'userId')
      .addSelect('appUser.uuid', 'userUuid')
      .where('claim.uuid = :claimUuid', { claimUuid })
      .getRawOne<{
        claimId: number | string;
        userId: number | string;
        userUuid: string;
      }>();
    return row
      ? {
          claimId: Number(row.claimId),
          userId: Number(row.userId),
          userUuid: row.userUuid,
        }
      : null;
  }

  private countCompleted(
    manager: EntityManager,
    userId: number,
    offerId: number,
    rewardDate: string,
  ): Promise<number> {
    return manager
      .getRepository(AdRewardClaim)
      .createQueryBuilder('claim')
      .where('claim.userId = :userId AND claim.adRewardOfferId = :offerId', {
        userId,
        offerId,
      })
      .andWhere(
        'claim.rewardDateKst = :rewardDate AND claim.status = :status',
        { rewardDate, status: 'COMPLETED' },
      )
      .getCount();
  }
}
