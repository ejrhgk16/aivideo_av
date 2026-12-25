import { describe, expect, it } from 'vitest';
import {
  GuardianConsentRequiredException,
  OnboardingRequiredException,
} from '../../../src/common/error/error.customExceptions.js';
import {
  assertPaidFeatureAllowed,
  guardianConsentRequired,
  guardianConsentView,
  isUnderConsentAge,
  koreanAge,
  type PaidFeatureUser,
} from '../../../src/identity/guardianConsent.js';

// 2026-12-05T15:30Z is already 2026-12-06 in KST.
const now = new Date('2026-12-05T15:30:00.000Z');

const member = (overrides: Partial<PaidFeatureUser> = {}): PaidFeatureUser => ({
  accountType: 'MEMBER',
  birthDate: '2000-01-01',
  onboardingCompletedAt: new Date('2026-12-01T00:00:00.000Z'),
  guardianConsentStatus: 'NONE',
  ...overrides,
});

describe('koreanAge', () => {
  it('counts 만 나이 on the KST calendar day', () => {
    expect(koreanAge('2012-12-06', now)).toBe(14); // birthday is today in KST
    expect(koreanAge('2012-12-07', now)).toBe(13);
    expect(koreanAge('2012-12-06', new Date('2026-12-05T14:59:59.999Z'))).toBe(13); // still 12-05 in KST
    expect(koreanAge(new Date('2012-12-06T00:00:00.000Z'), now)).toBe(14);
  });

  it('treats an unknown birth date as not under age', () => {
    expect(isUnderConsentAge(null, now)).toBe(false);
  });
});

describe('assertPaidFeatureAllowed', () => {
  it('lets adults and consented minors through', () => {
    expect(() => assertPaidFeatureAllowed(member(), now)).not.toThrow();
    expect(() => assertPaidFeatureAllowed(member({ birthDate: '2012-12-06' }), now)).not.toThrow();
    expect(() => assertPaidFeatureAllowed(member({ birthDate: '2015-03-01', guardianConsentStatus: 'GRANTED' }), now))
      .not.toThrow();
  });

  it.each(['NONE', 'PENDING'])('blocks a minor whose consent is %s', (status) => {
    expect(() => assertPaidFeatureAllowed(member({ birthDate: '2012-12-07', guardianConsentStatus: status }), now))
      .toThrow(GuardianConsentRequiredException);
  });

  it('blocks a member who left sign-up before onboarding (age unknown)', () => {
    expect(() => assertPaidFeatureAllowed(member({ birthDate: null, onboardingCompletedAt: null }), now))
      .toThrow(OnboardingRequiredException);
  });

  it('gates every consumer type, not only MEMBER', () => {
    for (const accountType of ['GUEST', 'SOMETHING_NEW']) {
      expect(() => assertPaidFeatureAllowed(member({ accountType, birthDate: null, onboardingCompletedAt: null }), now))
        .toThrow(OnboardingRequiredException);
      expect(() => assertPaidFeatureAllowed(member({ accountType, birthDate: '2015-03-01' }), now))
        .toThrow(GuardianConsentRequiredException);
    }
  });

  it('does not gate operator or partner accounts', () => {
    for (const accountType of ['OPERATOR', 'PARTNER']) {
      expect(() => assertPaidFeatureAllowed(member({ accountType, birthDate: null, onboardingCompletedAt: null }), now))
        .not.toThrow();
    }
  });
});

describe('guardianConsentView', () => {
  it('reports age, status and whether paid features are blocked', () => {
    expect(guardianConsentView(member(), now)).toEqual({ underAge: false, status: 'NONE', required: false });
    expect(guardianConsentView(member({ birthDate: '2015-03-01', guardianConsentStatus: 'PENDING' }), now))
      .toEqual({ underAge: true, status: 'PENDING', required: true });
    expect(guardianConsentView(member({ birthDate: '2015-03-01', guardianConsentStatus: 'GRANTED' }), now))
      .toEqual({ underAge: true, status: 'GRANTED', required: false });
    expect(guardianConsentRequired(member({ birthDate: '2015-03-01' }), now)).toBe(true);
  });

  it('falls back to NONE for an unknown stored value', () => {
    expect(guardianConsentView(member({ guardianConsentStatus: 'WHAT' }), now).status).toBe('NONE');
  });
});
