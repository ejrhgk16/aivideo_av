import { describe, expect, it } from 'vitest';
import type { DataSource, EntityManager } from 'typeorm';
import { ContentVideo, Drama, Episode } from '../../../src/content/entities/index.js';
import { User } from '../../../src/identity/entities/index.js';
import { EpisodeEntitlement, PointTransaction, Wallet } from '../../../src/economy/entities/index.js';
import { PointService } from '../../../src/economy/pointService.js';
import {
  GuardianConsentRequiredException,
  InsufficientPointsException,
  OnboardingRequiredException,
  PointEpisodeNotFoundException,
  PointWalletNotFoundException,
} from '../../../src/common/error/error.customExceptions.js';

const userUuid = '00000010-0000-4000-8000-000000000001';
const episodeUuid = '00000020-0000-4000-8000-000000000001';

function createFixture() {
  const state = {
    // An onboarded adult member: every consumer account type is checked by the paid-feature gate.
    user: {
      id: 7, uuid: userUuid, accountType: 'MEMBER', birthDate: '2000-01-01',
      onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z'), guardianConsentStatus: 'NONE',
    } as Record<string, unknown>,
    hasWallet: true,
    wallet: { userId: 7, availablePoints: 100 },
    episode: {
      id: 11,
      uuid: episodeUuid,
      pricePoints: 35,
      status: 'PUBLISHED',
      publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    } as {
      id: number;
      uuid: string;
      pricePoints: number;
      status: string;
      publishedAt: Date | null;
    } | null,
    dramaStatus: 'PUBLISHED',
    dramaPublishedAt: new Date('2026-01-01T00:00:00.000Z') as Date | null,
    videos: [
      { contentType: 'EPISODE', contentId: 11, kind: 'FULL' },
      { contentType: 'EPISODE', contentId: 12, kind: 'FULL' },
    ],
    pointTransactions: [] as Array<Record<string, unknown>>,
    entitlements: [] as Array<Record<string, unknown>>,
    walletLock: false,
    episodeLock: false,
    videoLock: false,
    isolation: [] as string[],
    failEntitlementInsert: false,
  };
  // Keep attempted writes visible even when the transaction restores its snapshot.
  const writeAttempts: string[] = [];
  let transactionQueue = Promise.resolve();
  const manager = {
    getRepository(entity: Function) {
      if (entity === User) {
        return { findOneBy: async () => state.user };
      }
      if (entity === Wallet) {
        return {
          findOne: async (options: { lock: { mode: string } }) => {
            state.walletLock = options.lock.mode === 'pessimistic_write';
            return state.hasWallet ? state.wallet : null;
          },
          update: async (_where: unknown, values: { availablePoints: number }) => {
            writeAttempts.push('wallet');
            state.wallet.availablePoints = values.availablePoints;
          },
        };
      }
      if (entity === PointTransaction) {
        return {
          create: (row: Record<string, unknown>) => ({ ...row }),
          save: async (row: Record<string, unknown>) => {
            writeAttempts.push('transaction');
            const saved = { ...row, id: state.pointTransactions.length + 1 };
            state.pointTransactions.push(saved);
            return saved;
          },
        };
      }
      if (entity === Episode) {
        let requestedUuid = '';
        const builder = {
          innerJoin: () => builder,
          where: (_condition: string, parameters: { episodeUuid: string }) => {
            requestedUuid = parameters.episodeUuid;
            return builder;
          },
          andWhere: () => builder,
          setLock: (mode: string) => {
            state.episodeLock = mode === 'pessimistic_read';
            return builder;
          },
          getOne: async () => {
            if (
              !state.episode ||
              state.episode.status !== 'PUBLISHED' ||
              !state.episode.publishedAt ||
              state.episode.publishedAt > new Date() ||
              state.dramaStatus !== 'PUBLISHED' ||
              !state.dramaPublishedAt ||
              state.dramaPublishedAt > new Date()
            ) return null;
            return requestedUuid.endsWith('0002')
              ? { ...state.episode, id: 12, uuid: requestedUuid }
              : state.episode;
          },
        };
        return { createQueryBuilder: () => builder };
      }
      if (entity === Drama) return {};
      if (entity === ContentVideo) {
        let filter: Pick<ContentVideo, 'contentType' | 'contentId' | 'kind'>;
        const builder = {
          select: () => builder,
          where: (where: typeof filter) => {
            filter = where;
            return builder;
          },
          setLock: (mode: string) => {
            state.videoLock = mode === 'pessimistic_read';
            return builder;
          },
          limit: () => builder,
          getOne: async () => state.videos.find((video) =>
            video.contentType === filter.contentType && video.contentId === filter.contentId && video.kind === filter.kind,
          ) ?? null,
        };
        return { createQueryBuilder: () => builder };
      }
      if (entity === EpisodeEntitlement) {
        return {
          findOneBy: async (where: { userId: number; episodeId: number }) =>
            state.entitlements.find((row) =>
              row.userId === where.userId && row.episodeId === where.episodeId,
            ) ?? null,
          insert: async (row: Record<string, unknown>) => {
            writeAttempts.push('entitlement');
            if (state.failEntitlementInsert) throw new Error('entitlement insert failed');
            state.entitlements.push({ ...row });
          },
        };
      }
      throw new Error('Unexpected repository');
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: (isolation: string, work: (manager: EntityManager) => Promise<unknown>) => {
      state.isolation.push(isolation);
      const run = transactionQueue.then(async () => {
        const snapshot = structuredClone(state);
        try {
          return await work(manager);
        } catch (error) {
          Object.assign(state, snapshot);
          throw error;
        }
      });
      transactionQueue = run.then(() => undefined, () => undefined);
      return run;
    },
  } as unknown as DataSource;
  return { service: new PointService(dataSource), state, writeAttempts };
}

describe('PointService', () => {
  it('charges the server episode price and links the ledger to a new entitlement', async () => {
    const { service, state } = createFixture();
    const result = await service.purchaseSingle(userUuid, episodeUuid);

    expect(result).toMatchObject({
      episodeUuid,
      chargedPoints: 35,
      availablePoints: 65,
    });
    expect(state.pointTransactions[0]).toMatchObject({
      amount: -35,
      balanceAfter: 65,
      transactionType: 'EPISODE_UNLOCK',
      walletUserId: 7,
    });
    expect(state.entitlements[0]).toMatchObject({
      userId: 7,
      episodeId: 11,
      acquisitionType: 'POINT_PURCHASE',
      unlockTransactionId: 1,
    });
    expect(state.wallet.availablePoints).toBe(65);
    expect(state.walletLock).toBe(true);
    expect(state.episodeLock).toBe(true);
    expect(state.videoLock).toBe(true);
    expect(state.isolation).toEqual(['READ COMMITTED']);
  });

  it('allows an exact-balance purchase and returns an existing entitlement without charging again', async () => {
    const { service, state } = createFixture();
    state.wallet.availablePoints = 35;
    const first = await service.purchaseSingle(userUuid, episodeUuid);
    state.episode!.pricePoints = 90;
    state.videos = [];
    const retry = await service.purchaseSingle(userUuid, episodeUuid);

    expect(first.availablePoints).toBe(0);
    expect(retry).toEqual({
      episodeUuid,
      entitlementUuid: first.entitlementUuid,
      chargedPoints: 0,
      availablePoints: 0,
    });
    expect(state.pointTransactions).toHaveLength(1);
    expect(state.entitlements).toHaveLength(1);
  });

  it('does not create a ledger or entitlement for a free episode', async () => {
    const { service, state } = createFixture();
    state.episode!.pricePoints = 0;
    state.videos = [];
    expect(await service.purchaseSingle(userUuid, episodeUuid)).toEqual({
      episodeUuid,
      entitlementUuid: null,
      chargedPoints: 0,
      availablePoints: 100,
    });
    expect(state.pointTransactions).toHaveLength(0);
    expect(state.entitlements).toHaveLength(0);
  });

  it.each([
    { kind: 'free', pricePoints: 0, entitlementUuid: null },
    { kind: 'already owned', pricePoints: 35, entitlementUuid: '00000030-0000-4000-8000-000000000001' },
  ])('returns a zero balance without a wallet for a $kind episode', async ({ pricePoints, entitlementUuid }) => {
    const { service, state, writeAttempts } = createFixture();
    state.hasWallet = false;
    state.episode!.pricePoints = pricePoints;
    if (entitlementUuid) {
      state.entitlements.push({ uuid: entitlementUuid, userId: 7, episodeId: 11 });
    }

    await expect(service.purchaseSingle(userUuid, episodeUuid)).resolves.toEqual({
      episodeUuid, entitlementUuid, chargedPoints: 0, availablePoints: 0,
    });
    expect(writeAttempts).toEqual([]);
  });

  it('still requires a wallet for a new paid purchase', async () => {
    const { service, state, writeAttempts } = createFixture();
    state.hasWallet = false;
    await expect(service.purchaseSingle(userUuid, episodeUuid)).rejects.toBeInstanceOf(PointWalletNotFoundException);
    expect(writeAttempts).toEqual([]);
  });

  it('returns 404 without charging or unlocking when the paid episode has no FULL video', async () => {
    const { service, state, writeAttempts } = createFixture();
    state.videos = [
      { contentType: 'EPISODE', contentId: 11, kind: 'PREVIEW' },
      { contentType: 'DRAMA', contentId: 11, kind: 'FULL' },
      { contentType: 'EPISODE', contentId: 12, kind: 'FULL' },
    ];

    await expect(service.purchaseSingle(userUuid, episodeUuid)).rejects.toBeInstanceOf(PointEpisodeNotFoundException);
    expect(writeAttempts).toEqual([]);
    expect(state.wallet.availablePoints).toBe(100);
    expect(state.pointTransactions).toHaveLength(0);
    expect(state.entitlements).toHaveLength(0);
  });

  it('rejects duplicate purchases before any writes and charges once after the FULL video is added', async () => {
    const { service, state, writeAttempts } = createFixture();
    state.videos = [];
    const purchase = () => service.purchaseSingle(userUuid, episodeUuid);

    await Promise.all([purchase(), purchase()].map(request => expect(request).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'POINT_EPISODE_NOT_FOUND',
      errorName: 'PointEpisodeNotFound',
    })));
    expect(writeAttempts).toEqual([]);

    state.videos.push({ contentType: 'EPISODE', contentId: 11, kind: 'FULL' });
    const results = await Promise.all([purchase(), purchase()]);
    expect(writeAttempts.sort()).toEqual(['entitlement', 'transaction', 'wallet']);
    expect(results.map(result => result.chargedPoints).sort()).toEqual([0, 35]);
    expect(results[0].entitlementUuid).toBe(results[1].entitlementUuid);
    expect(state.wallet.availablePoints).toBe(65);
    expect(state.pointTransactions).toHaveLength(1);
    expect(state.entitlements).toHaveLength(1);
  });

  it('returns 404 for an unavailable episode and makes no writes', async () => {
    const { service, state } = createFixture();
    state.episode = null;
    await expect(service.purchaseSingle(userUuid, episodeUuid)).rejects.toBeInstanceOf(PointEpisodeNotFoundException);
    expect(state.pointTransactions).toHaveLength(0);
    expect(state.entitlements).toHaveLength(0);
    expect(state.wallet.availablePoints).toBe(100);
  });

  it('returns 404 for hidden and future scheduled content', async () => {
    const cases = [
      (state: ReturnType<typeof createFixture>['state']) => { state.episode!.status = 'HIDDEN'; },
      (state: ReturnType<typeof createFixture>['state']) => { state.episode!.publishedAt = null; },
      (state: ReturnType<typeof createFixture>['state']) => {
        state.episode!.publishedAt = new Date(Date.now() + 60_000);
      },
      (state: ReturnType<typeof createFixture>['state']) => { state.dramaStatus = 'HIDDEN'; },
      (state: ReturnType<typeof createFixture>['state']) => { state.dramaPublishedAt = null; },
      (state: ReturnType<typeof createFixture>['state']) => {
        state.dramaPublishedAt = new Date(Date.now() + 60_000);
      },
    ];
    for (const makeUnavailable of cases) {
      const { service, state } = createFixture();
      makeUnavailable(state);
      await expect(service.purchaseSingle(userUuid, episodeUuid))
        .rejects.toBeInstanceOf(PointEpisodeNotFoundException);
      expect(state.pointTransactions).toHaveLength(0);
      expect(state.wallet.availablePoints).toBe(100);
    }
  });

  it('rejects insufficient points and rolls back when entitlement storage fails', async () => {
    const insufficient = createFixture();
    insufficient.state.wallet.availablePoints = 34;
    await expect(insufficient.service.purchaseSingle(userUuid, episodeUuid))
      .rejects.toBeInstanceOf(InsufficientPointsException);
    expect(insufficient.writeAttempts).toEqual([]);
    expect(insufficient.state.pointTransactions).toHaveLength(0);

    const failed = createFixture();
    failed.state.failEntitlementInsert = true;
    await expect(failed.service.purchaseSingle(userUuid, episodeUuid)).rejects.toThrow();
    expect(failed.state.pointTransactions).toHaveLength(0);
    expect(failed.state.wallet.availablePoints).toBe(100);
  });

  it('serializes concurrent purchases against the latest wallet balance', async () => {
    const { service, state } = createFixture();
    state.wallet.availablePoints = 50;
    const results = await Promise.allSettled([
      service.purchaseSingle(userUuid, episodeUuid),
      service.purchaseSingle(userUuid, '00000020-0000-4000-8000-000000000002'),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(state.wallet.availablePoints).toBe(15);
    expect(state.pointTransactions).toHaveLength(1);
  });

  it('charges only once for concurrent requests for the same episode', async () => {
    const { service, state } = createFixture();
    const results = await Promise.all([
      service.purchaseSingle(userUuid, episodeUuid),
      service.purchaseSingle(userUuid, episodeUuid),
    ]);

    expect(results.map(({ chargedPoints }) => chargedPoints).sort()).toEqual([0, 35]);
    expect(results[0].entitlementUuid).toBe(results[1].entitlementUuid);
    expect(state.wallet.availablePoints).toBe(65);
    expect(state.pointTransactions).toHaveLength(1);
    expect(state.entitlements).toHaveLength(1);
  });

  describe('guardian consent', () => {
    const minor = {
      id: 7, uuid: userUuid, accountType: 'MEMBER', birthDate: '2016-05-05',
      onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z'), guardianConsentStatus: 'NONE',
    };

    it.each(['NONE', 'PENDING'])('refuses a paid episode for a minor whose consent is %s, without charging', async (status) => {
      const { service, state } = createFixture();
      state.user = { ...minor, guardianConsentStatus: status };
      state.videos = [];
      await expect(service.purchaseSingle(userUuid, episodeUuid)).rejects.toBeInstanceOf(GuardianConsentRequiredException);
      expect(state.wallet.availablePoints).toBe(100);
      expect(state.pointTransactions).toHaveLength(0);
      expect(state.entitlements).toHaveLength(0);
    });

    it('charges a minor once consent is GRANTED', async () => {
      const { service, state } = createFixture();
      state.user = { ...minor, guardianConsentStatus: 'GRANTED' };
      await expect(service.purchaseSingle(userUuid, episodeUuid)).resolves.toMatchObject({ chargedPoints: 35 });
    });

    it('keeps free episodes open to a minor without consent', async () => {
      const { service, state } = createFixture();
      state.user = minor;
      state.episode!.pricePoints = 0;
      await expect(service.purchaseSingle(userUuid, episodeUuid)).resolves.toMatchObject({ chargedPoints: 0 });
    });

    it('refuses a member who has not finished onboarding', async () => {
      const { service, state } = createFixture();
      state.user = { ...minor, birthDate: null, onboardingCompletedAt: null };
      await expect(service.purchaseSingle(userUuid, episodeUuid)).rejects.toBeInstanceOf(OnboardingRequiredException);
      expect(state.pointTransactions).toHaveLength(0);
    });
  });
});
