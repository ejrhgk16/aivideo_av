import { describe, expect, it, vi } from 'vitest';
import {
  AD_REWARD_CLAIM_TTL_MS,
  AdRewardService,
  adUnitKey,
  decideCompletion,
  kstDate,
  offerAdUnitKeys,
  promisedRewardPoints,
  type CompletionSource,
} from '../../../src/economy/adRewardService.js';
import { User } from '../../../src/identity/entities/index.js';
import { AdRewardClaim, AdRewardOffer, PointTransaction, Wallet } from '../../../src/economy/entities/index.js';
import {
  AdMobSsvVerifier,
  DevAdRewardVerifier,
  hashAdRewardUserId,
  type AdMobRewardEvent,
} from '../../../src/economy/adRewardVerifier.js';
import {
  AdRewardClaimExpiredException,
  AdRewardClaimNotFoundException,
  AdRewardClaimRejectedException,
  AdRewardDailyLimitExceededException,
  AdRewardNotVerifiedException,
  AdRewardSsvRejectedException,
  GuardianConsentRequiredException,
  OnboardingRequiredException,
} from '../../../src/common/error/error.customExceptions.js';

const startedAt = new Date('2026-12-03T03:00:00.000Z');
const now = new Date(startedAt.getTime() + 60_000);
const client: CompletionSource = { kind: 'client', clientCompletionGrants: true };
const ssv = (overrides: Partial<Extract<CompletionSource, { kind: 'ssv' }>> = {}): CompletionSource => ({
  kind: 'ssv', providerEventId: 'admob:tx-1', rewardAmount: 20, providerEventUsedElsewhere: false, ...overrides,
});

function decide(overrides: Partial<Parameters<typeof decideCompletion>[0]> = {}) {
  return decideCompletion({
    claim: { status: 'STARTED', startedAt, providerEventId: null },
    rewardPoints: 20,
    dailyLimit: 5,
    completedToday: 0,
    now,
    source: client,
    ...overrides,
  });
}

describe('decideCompletion', () => {
  it('grants a started claim within the limit', () => {
    expect(decide()).toBe('GRANT');
    expect(decide({ source: ssv() })).toBe('GRANT');
    expect(decide({ completedToday: 4 })).toBe('GRANT');
  });

  it('refuses the daily limit at completion time', () => {
    expect(decide({ completedToday: 5 })).toBe('DAILY_LIMIT');
    expect(decide({ completedToday: 5, source: ssv() })).toBe('DAILY_LIMIT');
  });

  it('never grants a completed claim twice', () => {
    const completed = { status: 'COMPLETED', startedAt, providerEventId: 'admob:tx-1' };
    expect(decide({ claim: completed })).toBe('ALREADY_COMPLETED');
    expect(decide({ claim: completed, source: ssv() })).toBe('ALREADY_COMPLETED');
    expect(decide({ claim: completed, source: ssv({ providerEventId: 'admob:tx-2' }) })).toBe('CLAIM_CLOSED');
    expect(decide({ claim: { ...completed, providerEventId: null }, source: { kind: 'client', clientCompletionGrants: false } }))
      .toBe('ALREADY_COMPLETED');
  });

  it('requires SSV when the client cannot grant (production)', () => {
    expect(decide({ source: { kind: 'client', clientCompletionGrants: false } })).toBe('NOT_VERIFIED');
  });

  it('refuses expired claims', () => {
    const late = new Date(startedAt.getTime() + AD_REWARD_CLAIM_TTL_MS + 1);
    expect(decide({ now: late })).toBe('EXPIRED');
    expect(decide({ now: late, source: ssv() })).toBe('EXPIRED');
    expect(decide({ now: new Date(startedAt.getTime() + AD_REWARD_CLAIM_TTL_MS) })).toBe('GRANT');
  });

  it('refuses a reused AdMob transaction and a reward amount different from the offer', () => {
    expect(decide({ source: ssv({ providerEventUsedElsewhere: true }) })).toBe('EVENT_REUSED');
    expect(decide({ source: ssv({ rewardAmount: 10 }) })).toBe('REWARD_MISMATCH');
  });

  it('refuses an SSV callback from an ad unit that is not the offer\'s', () => {
    expect(decide({ source: ssv({ adUnitMatchesOffer: false }) })).toBe('REWARD_MISMATCH');
    expect(decide({ source: ssv({ adUnitMatchesOffer: true }) })).toBe('GRANT');
    expect(decide({ source: ssv({ adUnitMatchesOffer: undefined }) })).toBe('GRANT');
  });

  it.each(['REJECTED', 'ABANDONED'])('refuses %s claims', (status) => {
    expect(decide({ claim: { status, startedAt, providerEventId: null } })).toBe('CLAIM_CLOSED');
  });
});

describe('ad unit and promised amount helpers', () => {
  it('compares ad units by the numeric part AdMob sends', () => {
    expect(adUnitKey('ca-app-pub-3940256099942544/5224354917')).toBe('5224354917');
    expect(adUnitKey(' 5224354917 ')).toBe('5224354917');
    expect(offerAdUnitKeys({ adUnitIdAndroid: 'ca-app-pub-1/111', adUnitIdIos: null })).toEqual(['111']);
    expect(offerAdUnitKeys({ adUnitIdAndroid: ' ', adUnitIdIos: 'ca-app-pub-1/222' })).toEqual(['222']);
  });

  it('pays the amount recorded at start, or the offer for claims made before it was recorded', () => {
    expect(promisedRewardPoints({ rewardPoints: 20 }, { rewardPoints: 30 })).toBe(20);
    expect(promisedRewardPoints({ rewardPoints: null }, { rewardPoints: 30 })).toBe(30);
  });
});

describe('kstDate', () => {
  it('switches the reward day at midnight in Korea', () => {
    expect(kstDate(new Date('2026-12-03T14:59:59.999Z'))).toBe('2026-12-03');
    expect(kstDate(new Date('2026-12-03T15:00:00.000Z'))).toBe('2026-12-04');
  });
});

const userUuid = '00000010-0000-4000-8000-000000000001';
const claimUuid = '5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61';

function createService(options: { dev: boolean; event?: AdMobRewardEvent }) {
  const adMob = new AdMobSsvVerifier({ getKey: async () => null }, new Set());
  vi.spyOn(adMob, 'verifyCallback').mockResolvedValue(options.event as AdMobRewardEvent);
  const verifier = options.dev ? new DevAdRewardVerifier() : adMob;
  const service = new AdRewardService({} as never, verifier as never, adMob);
  const internals = service as unknown as {
    findClaimOwner: (uuid: string) => Promise<unknown>;
    complete: (claimId: number, userId: number, source: CompletionSource) => Promise<unknown>;
  };
  const findClaimOwner = vi.spyOn(internals, 'findClaimOwner')
    .mockResolvedValue({ claimId: 3, userId: 7, userUuid });
  const complete = vi.spyOn(internals, 'complete');
  return { service, findClaimOwner, complete };
}

const result = (decision: string) => ({ decision, claimUuid, rewardPoints: 20, availablePoints: 120 });

describe('AdRewardService.completeClaim', () => {
  it('lets the dev verifier grant on client completion', async () => {
    const { service, complete } = createService({ dev: true });
    complete.mockResolvedValue(result('GRANT'));
    await expect(service.completeClaim(userUuid, claimUuid)).resolves.toEqual({
      claimUuid, status: 'COMPLETED', rewardPoints: 20, availablePoints: 120,
    });
    expect(complete).toHaveBeenCalledWith(3, 7, { kind: 'client', clientCompletionGrants: true });
  });

  it('asks the AdMob verifier path not to grant on client completion', async () => {
    const { service, complete } = createService({ dev: false });
    complete.mockResolvedValue(result('NOT_VERIFIED'));
    await expect(service.completeClaim(userUuid, claimUuid)).rejects.toBeInstanceOf(AdRewardNotVerifiedException);
    expect(complete).toHaveBeenCalledWith(3, 7, { kind: 'client', clientCompletionGrants: false });
  });

  it('returns the final state for a claim already granted by SSV', async () => {
    const { service, complete } = createService({ dev: false });
    complete.mockResolvedValue(result('ALREADY_COMPLETED'));
    await expect(service.completeClaim(userUuid, claimUuid)).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('hides another user\'s claim as not found', async () => {
    const { service, findClaimOwner, complete } = createService({ dev: true });
    findClaimOwner.mockResolvedValue({ claimId: 3, userId: 8, userUuid: '00000010-0000-4000-8000-000000000002' });
    await expect(service.completeClaim(userUuid, claimUuid)).rejects.toBeInstanceOf(AdRewardClaimNotFoundException);
    findClaimOwner.mockResolvedValue(null);
    await expect(service.completeClaim(userUuid, claimUuid)).rejects.toBeInstanceOf(AdRewardClaimNotFoundException);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    ['EXPIRED', AdRewardClaimExpiredException],
    ['DAILY_LIMIT', AdRewardDailyLimitExceededException],
    ['CLAIM_CLOSED', AdRewardClaimRejectedException],
    ['GUARDIAN_CONSENT_REQUIRED', GuardianConsentRequiredException],
    ['ONBOARDING_REQUIRED', OnboardingRequiredException],
  ])('maps %s to its error', async (decision, error) => {
    const { service, complete } = createService({ dev: true });
    complete.mockResolvedValue(result(decision));
    await expect(service.completeClaim(userUuid, claimUuid)).rejects.toBeInstanceOf(error);
  });
});

describe('AdRewardService.handleAdMobCallback', () => {
  const event: AdMobRewardEvent = {
    claimUuid, userIdHash: hashAdRewardUserId(userUuid), adUnit: '1234567890', rewardAmount: 20, transactionId: 'tx-1',
  };

  it('grants through SSV with the AdMob transaction as the provider event', async () => {
    const { service, complete } = createService({ dev: false, event });
    complete.mockResolvedValue(result('GRANT'));
    await expect(service.handleAdMobCallback('q')).resolves.toEqual({ result: 'GRANTED' });
    expect(complete).toHaveBeenCalledWith(3, 7, {
      kind: 'ssv', providerEventId: 'admob:tx-1', rewardAmount: 20, providerEventUsedElsewhere: false, adUnit: '1234567890',
    });
  });

  it('treats a repeated delivery as already granted', async () => {
    const { service, complete } = createService({ dev: false, event });
    complete.mockResolvedValue(result('ALREADY_COMPLETED'));
    await expect(service.handleAdMobCallback('q')).resolves.toEqual({ result: 'ALREADY_GRANTED' });
  });

  it('acknowledges the console test request without touching claims', async () => {
    const { service, findClaimOwner, complete } = createService({ dev: false, event: { ...event, claimUuid: null } });
    await expect(service.handleAdMobCallback('q')).resolves.toEqual({ result: 'ACKNOWLEDGED' });
    expect(findClaimOwner).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    ['user_mismatch', { userIdHash: hashAdRewardUserId('someone-else') }, undefined],
    ['user_mismatch', { userIdHash: null }, undefined],
    ['unknown_claim', {}, null],
  ])('rejects %s', async (reason, eventOverrides, owner) => {
    const { service, findClaimOwner, complete } = createService({ dev: false, event: { ...event, ...eventOverrides } });
    if (owner === null) findClaimOwner.mockResolvedValue(null);
    const error = await service.handleAdMobCallback('q').catch(e => e);
    expect(error).toBeInstanceOf(AdRewardSsvRejectedException);
    expect(error.reason).toBe(reason);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(['EVENT_REUSED', 'REWARD_MISMATCH', 'EXPIRED', 'DAILY_LIMIT', 'CLAIM_CLOSED', 'GUARDIAN_CONSENT_REQUIRED'])(
    'rejects a %s decision', async (decision) => {
      const { service, complete } = createService({ dev: false, event });
      complete.mockResolvedValue(result(decision));
      const error = await service.handleAdMobCallback('q').catch(e => e);
      expect(error).toBeInstanceOf(AdRewardSsvRejectedException);
      expect(error.reason).toBe(decision.toLowerCase());
    });
});

/** Runs the real grant transaction against an in-memory stand-in for the four tables it touches. */
function createGrantFixture(options: { dev: boolean }) {
  const state = {
    wallet: { userId: 7, availablePoints: 100 },
    claim: {
      id: 3, uuid: claimUuid, userId: 7, adRewardOfferId: 1, status: 'STARTED', rewardDateKst: kstDate(new Date()),
      rewardPoints: 20 as number | null, providerEventId: null as string | null, startedAt: new Date(),
      clientReportedAt: null as Date | null,
    },
    offer: {
      id: 1, uuid: 'offer-1', rewardPoints: 20, dailyLimit: 5, isActive: true,
      adUnitIdAndroid: 'ca-app-pub-1/111' as string | null, adUnitIdIos: 'ca-app-pub-1/222' as string | null,
    },
    user: {
      id: 7, uuid: userUuid, accountType: 'MEMBER', birthDate: '2000-01-01' as string | null,
      onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z') as Date | null, guardianConsentStatus: 'NONE',
    },
    transactions: [] as Array<Record<string, unknown>>,
  };
  const builder = (getOne: () => unknown, extra: Record<string, unknown> = {}) => {
    const b: Record<string, unknown> = {};
    for (const name of ['where', 'andWhere', 'setLock', 'innerJoin', 'select', 'addSelect']) b[name] = () => b;
    b.getOne = async () => getOne();
    b.getOneOrFail = async () => getOne();
    b.getCount = async () => 0;
    b.getExists = async () => false;
    return Object.assign(b, extra);
  };
  const manager = {
    getRepository(entity: unknown) {
      if (entity === Wallet) return {
        createQueryBuilder: () => builder(() => state.wallet),
        update: async (_w: unknown, values: { availablePoints: number }) => { state.wallet.availablePoints = values.availablePoints; },
      };
      if (entity === AdRewardClaim) return {
        createQueryBuilder: () => builder(() => state.claim),
        update: async (_w: unknown, values: Record<string, unknown>) => { Object.assign(state.claim, values); },
      };
      if (entity === AdRewardOffer) return { createQueryBuilder: () => builder(() => state.offer) };
      if (entity === User) return { createQueryBuilder: () => builder(() => state.user) };
      if (entity === PointTransaction) return {
        create: (row: Record<string, unknown>) => row,
        save: async (row: Record<string, unknown>) => { state.transactions.push(row); return { ...row, id: 99 }; },
      };
      throw new Error('Unexpected repository');
    },
  };
  const dataSource = { transaction: async (_iso: string, work: (m: unknown) => unknown) => work(manager) };
  const adMob = new AdMobSsvVerifier({ getKey: async () => null }, new Set());
  const verifier = options.dev ? new DevAdRewardVerifier() : adMob;
  const service = new AdRewardService(dataSource as never, verifier as never, adMob);
  const complete = (source: CompletionSource & { adUnit?: string }) =>
    (service as unknown as { complete: (id: number, user: number, s: unknown) => Promise<{ decision: string; rewardPoints: number }> })
      .complete(3, 7, source);
  return { state, complete };
}

describe('AdRewardService grant transaction', () => {
  const ssvSource = (adUnit: string, rewardAmount = 20) => ({
    kind: 'ssv' as const, providerEventId: 'admob:tx-9', rewardAmount, providerEventUsedElsewhere: false, adUnit,
  });

  it('pays the amount promised at start even after an operator edits the offer', async () => {
    const { state, complete } = createGrantFixture({ dev: true });
    state.offer.rewardPoints = 50;
    const result = await complete({ kind: 'client', clientCompletionGrants: true });
    expect(result).toMatchObject({ decision: 'GRANT', rewardPoints: 20 });
    expect(state.wallet.availablePoints).toBe(120);
    expect(state.transactions[0]).toMatchObject({ amount: 20, balanceAfter: 120 });
  });

  it('grants an SSV callback from either of the offer\'s units and refuses any other unit', async () => {
    const ok = createGrantFixture({ dev: false });
    await expect(ok.complete(ssvSource('222'))).resolves.toMatchObject({ decision: 'GRANT' });
    const other = createGrantFixture({ dev: false });
    await expect(other.complete(ssvSource('333'))).resolves.toMatchObject({ decision: 'REWARD_MISMATCH' });
    expect(other.state.claim.status).toBe('REJECTED');
    expect(other.state.transactions).toHaveLength(0);
  });

  it.each([
    ['no unit', null, null],
    ['only blank units', '  ', ''],
  ])('refuses every SSV callback for an offer with %s', async (_label, android, ios) => {
    const { state, complete } = createGrantFixture({ dev: false });
    state.offer.adUnitIdAndroid = android;
    state.offer.adUnitIdIos = ios;
    await expect(complete(ssvSource('222'))).resolves.toMatchObject({ decision: 'REWARD_MISMATCH' });
    expect(state.claim.status).toBe('REJECTED');
    expect(state.transactions).toHaveLength(0);
  });

  it('checks the SSV amount against the promised amount, not the edited offer', async () => {
    const { state, complete } = createGrantFixture({ dev: false });
    state.offer.rewardPoints = 50;
    await expect(complete(ssvSource('111', 20))).resolves.toMatchObject({ decision: 'GRANT', rewardPoints: 20 });
  });

  it('pays nothing to a minor without consent and leaves the claim open', async () => {
    const { state, complete } = createGrantFixture({ dev: false });
    state.user.birthDate = '2016-05-05';
    await expect(complete(ssvSource('111'))).resolves.toMatchObject({ decision: 'GUARDIAN_CONSENT_REQUIRED' });
    expect(state.claim.status).toBe('STARTED');
    expect(state.wallet.availablePoints).toBe(100);
    expect(state.transactions).toHaveLength(0);
  });

  it('marks a claim the app reported but that is not paid yet, so start will not reuse it', async () => {
    const { state, complete } = createGrantFixture({ dev: false });
    await expect(complete({ kind: 'client', clientCompletionGrants: false }))
      .resolves.toMatchObject({ decision: 'NOT_VERIFIED' });
    expect(state.claim.status).toBe('STARTED');
    expect(state.claim.clientReportedAt).toBeInstanceOf(Date);

    // A repeated report keeps the first time; the late SSV still pays the same claim.
    const first = state.claim.clientReportedAt;
    await complete({ kind: 'client', clientCompletionGrants: false });
    expect(state.claim.clientReportedAt).toBe(first);
    await expect(complete(ssvSource('111'))).resolves.toMatchObject({ decision: 'GRANT' });
  });

  it('does not mark the claim on an SSV callback', async () => {
    const { state, complete } = createGrantFixture({ dev: false });
    state.user.birthDate = '2016-05-05';
    await complete(ssvSource('111'));
    expect(state.claim.clientReportedAt).toBeNull();
  });

  it('pays nothing to a member who has not finished onboarding', async () => {
    const { state, complete } = createGrantFixture({ dev: true });
    state.user.onboardingCompletedAt = null;
    state.user.birthDate = null;
    await expect(complete({ kind: 'client', clientCompletionGrants: true }))
      .resolves.toMatchObject({ decision: 'ONBOARDING_REQUIRED' });
    expect(state.transactions).toHaveLength(0);
  });
});

describe('AdRewardService.startClaim', () => {
  function startFixture(options: { dev: boolean; user?: Record<string, unknown>; open?: Record<string, unknown> }) {
    const inserted: Array<Record<string, unknown>> = [];
    const locks: string[] = [];
    const claimFilters: Array<[string, unknown]> = [];
    const offerFilters: string[] = [];
    const offer = {
      id: 1, uuid: 'offer-1', rewardPoints: 20, dailyLimit: 5, isActive: true,
      adUnitIdAndroid: 'ca-app-pub-1/111', adUnitIdIos: null,
    };
    const user = options.user ?? {
      id: 7, uuid: userUuid, accountType: 'MEMBER', birthDate: '2000-01-01',
      onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z'), guardianConsentStatus: 'NONE',
    };
    const builder = (result: unknown, name: string) => {
      const b: Record<string, unknown> = {
        where: (condition: string, params?: unknown) => { if (name === 'claim') claimFilters.push([condition, params]); return b; },
        andWhere: (condition: string, params?: unknown) => {
          if (name === 'claim') claimFilters.push([condition, params]);
          else offerFilters.push(condition);
          return b;
        },
        setLock: (mode: string) => { locks.push(`${name}:${mode}`); return b; },
        orderBy: () => b,
        getOne: async () => result,
        getCount: async () => 0,
      };
      return b;
    };
    const manager = {
      getRepository(entity: unknown) {
        if (entity === User) return { createQueryBuilder: () => builder(user, 'user') };
        if (entity === AdRewardOffer) return { createQueryBuilder: () => builder(offer, 'offer') };
        if (entity === AdRewardClaim) return {
          createQueryBuilder: () => builder(options.open ?? null, 'claim'),
          insert: async (row: Record<string, unknown>) => { inserted.push(row); },
        };
        throw new Error('Unexpected repository');
      },
    };
    const adMob = new AdMobSsvVerifier({ getKey: async () => null }, new Set());
    const verifier = options.dev ? new DevAdRewardVerifier() : adMob;
    const isolation: string[] = [];
    const dataSource = {
      manager,
      transaction: async (level: string, work: (m: unknown) => unknown) => { isolation.push(level); return work(manager); },
    };
    const service = new AdRewardService(dataSource as never, verifier as never, adMob);
    return { service, inserted, offerFilters, locks, claimFilters, isolation };
  }

  it('locks the user row in a transaction so starts of one user run one at a time', async () => {
    const { service, locks, isolation } = startFixture({ dev: false });
    await service.startClaim(userUuid, 'offer-1');
    expect(isolation).toEqual(['READ COMMITTED']);
    expect(locks).toEqual(['user:pessimistic_write']);
  });

  it('hands back the open claim instead of starting a second one', async () => {
    const now = new Date('2026-12-06T01:00:00.000Z');
    const startedAt = new Date('2026-12-06T00:50:00.000Z');
    const { service, inserted, claimFilters } = startFixture({
      dev: false,
      open: { id: 9, uuid: 'claim-open', status: 'STARTED', rewardPoints: 30, startedAt },
    });
    const started = await service.startClaim(userUuid, 'offer-1', now);

    expect(inserted).toHaveLength(0);
    expect(started).toMatchObject({
      claimUuid: 'claim-open',
      rewardPoints: 30, // the amount that claim promised, not the offer's current 20
      expiresAt: '2026-12-06T01:20:00.000Z',
      ssv: { customData: 'claim-open' },
    });
    // Only today's STARTED claim of this user and offer that the app has not reported yet and that has at least
    // 5 of its 30 minutes left counts as open.
    expect(claimFilters).toEqual(expect.arrayContaining([
      ['claim.userId = :userId AND claim.adRewardOfferId = :offerId', { userId: 7, offerId: 1 }],
      ['claim.status = :status AND claim.rewardDateKst = :today', { status: 'STARTED', today: '2026-12-06' }],
      ['claim.startedAt > :openSince', { openSince: new Date('2026-12-06T00:35:00.000Z') }],
      ['claim.clientReportedAt IS NULL', undefined],
    ]));
  });

  it('records the promised amount on the claim and returns the offer\'s ad units', async () => {
    const { service, inserted, offerFilters } = startFixture({ dev: false });
    const started = await service.startClaim(userUuid, 'offer-1', new Date('2026-12-06T01:00:00.000Z'));
    expect(inserted[0]).toMatchObject({ rewardPoints: 20, status: 'STARTED', rewardDateKst: '2026-12-06' });
    expect(started).toMatchObject({ rewardPoints: 20, adUnitIds: { android: 'ca-app-pub-1/111', ios: null } });
    // With AdMob an offer without any ad unit cannot be started.
    expect(offerFilters).toContain(
      "(NULLIF(TRIM(offer.adUnitIdAndroid), '') IS NOT NULL OR NULLIF(TRIM(offer.adUnitIdIos), '') IS NOT NULL)",
    );
  });

  it('does not require an ad unit with the dev verifier', async () => {
    const { service, offerFilters } = startFixture({ dev: true });
    await service.startClaim(userUuid, 'offer-1');
    expect(offerFilters).toContain('1 = 1');
  });

  it('refuses to start a claim for a minor without consent', async () => {
    const { service, inserted } = startFixture({
      dev: false,
      user: {
        id: 7, uuid: userUuid, accountType: 'MEMBER', birthDate: '2016-05-05',
        onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z'), guardianConsentStatus: 'PENDING',
      },
    });
    await expect(service.startClaim(userUuid, 'offer-1')).rejects.toBeInstanceOf(GuardianConsentRequiredException);
    expect(inserted).toHaveLength(0);
  });
});
