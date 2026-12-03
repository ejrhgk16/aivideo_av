import { describe, expect, it, vi } from 'vitest';
import {
  AD_REWARD_CLAIM_TTL_MS,
  AdRewardService,
  decideCompletion,
  kstDate,
  type CompletionSource,
} from '../../../src/economy/adRewardService.js';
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

  it.each(['REJECTED', 'ABANDONED'])('refuses %s claims', (status) => {
    expect(decide({ claim: { status, startedAt, providerEventId: null } })).toBe('CLAIM_CLOSED');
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
      kind: 'ssv', providerEventId: 'admob:tx-1', rewardAmount: 20, providerEventUsedElsewhere: false,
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

  it.each(['EVENT_REUSED', 'REWARD_MISMATCH', 'EXPIRED', 'DAILY_LIMIT', 'CLAIM_CLOSED'])(
    'rejects a %s decision', async (decision) => {
      const { service, complete } = createService({ dev: false, event });
      complete.mockResolvedValue(result(decision));
      const error = await service.handleAdMobCallback('q').catch(e => e);
      expect(error).toBeInstanceOf(AdRewardSsvRejectedException);
      expect(error.reason).toBe(decision.toLowerCase());
    });
});
