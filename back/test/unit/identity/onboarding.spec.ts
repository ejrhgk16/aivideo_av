import { describe, expect, it, vi } from 'vitest';
import {
  InvalidOnboardingInputException,
  OnboardingAlreadyCompletedException,
} from '../../../src/common/error/error.customExceptions.js';
import { User, UserTermsAgreement } from '../../../src/identity/entities/index.js';
import { OnboardingController, assertRequiredAgreements, parseBirthDate } from '../../../src/identity/onboardingController.js';
import { OnboardingService, REQUIRED_TERMS_VERSIONS } from '../../../src/identity/onboardingService.js';

const agreements = [
  { type: 'TERMS', version: REQUIRED_TERMS_VERSIONS.TERMS },
  { type: 'PRIVACY', version: REQUIRED_TERMS_VERSIONS.PRIVACY },
];

describe('onboarding input', () => {
  // 2026-12-01T15:30Z is already 2026-12-02 in KST.
  const now = new Date('2026-12-01T15:30:00.000Z');

  it('accepts real dates up to today in KST', () => {
    expect(parseBirthDate('2026-12-02', now)).toBe('2026-12-02');
    expect(parseBirthDate('2008-02-29', now)).toBe('2008-02-29');
    expect(parseBirthDate('1906-12-02', now)).toBe('1906-12-02'); // 만 120세
  });

  it.each(['2026-12-03', '2007-02-29', '2026-13-01', '2026-1-01', '1905-12-02', 20000101, null])('rejects %s', (value) => {
    expect(() => parseBirthDate(value, now)).toThrow(InvalidOnboardingInputException);
  });

  it('requires exactly the current version of every required document', () => {
    expect(() => assertRequiredAgreements(agreements)).not.toThrow();
    expect(() => assertRequiredAgreements([...agreements].reverse())).not.toThrow();
    for (const invalid of [
      undefined,
      agreements.slice(0, 1),
      [agreements[0], agreements[0]],
      [agreements[0], { type: 'PRIVACY', version: 'old' }],
      [...agreements, { type: 'MARKETING', version: '1' }],
    ]) {
      expect(() => assertRequiredAgreements(invalid)).toThrow(InvalidOnboardingInputException);
    }
  });

  it('validates before calling the service', () => {
    const service = { complete: vi.fn() };
    const controller = new OnboardingController(service as never);
    const request = { user: { uuid: 'u' } } as never;
    expect(() => controller.complete(request, { birthDate: '2000-01-01' })).toThrow(InvalidOnboardingInputException);
    expect(() => controller.complete(request, [])).toThrow(InvalidOnboardingInputException);
    expect(service.complete).not.toHaveBeenCalled();
    controller.complete(request, { birthDate: '2000-01-01', agreements });
    expect(service.complete).toHaveBeenCalledWith('u', { birthDate: '2000-01-01' });
  });
});

describe('OnboardingService', () => {
  function setup(user: { id: number; onboardingCompletedAt: Date | null } | null) {
    const userQuery = {
      where: vi.fn().mockReturnThis(), andWhere: vi.fn().mockReturnThis(), setLock: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue(user),
    };
    const update = { update: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), execute: vi.fn() };
    const userRepo = { createQueryBuilder: vi.fn((alias?: string) => alias ? userQuery : update) };
    const agreementRepo = { create: vi.fn((value) => value), insert: vi.fn() };
    const manager = { getRepository: vi.fn((entity) => entity === User ? userRepo : entity === UserTermsAgreement ? agreementRepo : null) };
    const dataSource = { transaction: vi.fn(async (operation) => operation(manager)) };
    return { service: new OnboardingService(dataSource as never), userQuery, update, agreementRepo };
  }

  it('locks the user, records each agreement with one timestamp and stores the birth date', async () => {
    const { service, userQuery, update, agreementRepo } = setup({ id: 9, onboardingCompletedAt: null });
    const result = await service.complete('u', { birthDate: '2000-01-01' });

    expect(userQuery.setLock).toHaveBeenCalledWith('pessimistic_write');
    const rows = agreementRepo.insert.mock.calls[0][0];
    expect(rows).toEqual([
      expect.objectContaining({ userId: 9, termsType: 'TERMS', termsVersion: REQUIRED_TERMS_VERSIONS.TERMS }),
      expect.objectContaining({ userId: 9, termsType: 'PRIVACY', termsVersion: REQUIRED_TERMS_VERSIONS.PRIVACY }),
    ]);
    expect(rows[0].agreedAt).toBe(rows[1].agreedAt);
    expect(update.set).toHaveBeenCalledWith(expect.objectContaining({ birthDate: '2000-01-01', onboardingCompletedAt: rows[0].agreedAt }));
    expect(result).toEqual({ birthDate: '2000-01-01', onboardingCompletedAt: rows[0].agreedAt.toISOString() });
  });

  it('refuses a second onboarding without writing', async () => {
    const { service, agreementRepo } = setup({ id: 9, onboardingCompletedAt: new Date() });
    await expect(service.complete('u', { birthDate: '2000-01-01' })).rejects.toBeInstanceOf(OnboardingAlreadyCompletedException);
    expect(agreementRepo.insert).not.toHaveBeenCalled();
  });
});
