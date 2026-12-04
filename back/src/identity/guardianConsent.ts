import {
  GuardianConsentRequiredException,
  OnboardingRequiredException,
} from '../common/error/error.customExceptions.js';

/** 만 14세 미만은 법정대리인(보호자) 동의 전까지 유료 기능(포인트 구매·광고 보상)을 쓸 수 없다. */
export const GUARDIAN_CONSENT_AGE = 14;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const GUARDIAN_CONSENT_STATUSES = ['NONE', 'PENDING', 'GRANTED'] as const;
export type GuardianConsentStatus = (typeof GUARDIAN_CONSENT_STATUSES)[number];

export type PaidFeatureUser = {
  accountType: string;
  birthDate: string | Date | null;
  onboardingCompletedAt: Date | null;
  guardianConsentStatus: string;
};

function dateParts(value: string | Date): [number, number, number] {
  const text = typeof value === 'string' ? value : value.toISOString().slice(0, 10);
  const [year, month, day] = text.slice(0, 10).split('-').map(Number);
  return [year, month, day];
}

/** 만 나이 in KST, the same rule onboarding uses to accept a birth date. */
export function koreanAge(birthDate: string | Date, now = new Date()): number {
  const [year, month, day] = dateParts(birthDate);
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  const todayMonth = kst.getUTCMonth() + 1;
  const todayDay = kst.getUTCDate();
  const beforeBirthday = todayMonth < month || (todayMonth === month && todayDay < day);
  return kst.getUTCFullYear() - year - (beforeBirthday ? 1 : 0);
}

/** Age is derived from birth_date on every check, so a user turns 14 without any write. */
export function isUnderConsentAge(birthDate: string | Date | null, now = new Date()): boolean {
  return birthDate !== null && koreanAge(birthDate, now) < GUARDIAN_CONSENT_AGE;
}

export function guardianConsentRequired(user: PaidFeatureUser, now = new Date()): boolean {
  return isUnderConsentAge(user.birthDate, now) && user.guardianConsentStatus !== 'GRANTED';
}

/** Operator and partner accounts are not consumers. Every other type (MEMBER, GUEST, any later one) is gated. */
const UNGATED_ACCOUNT_TYPES: readonly string[] = ['OPERATOR', 'PARTNER'];

/**
 * Gate for every paid feature. A consumer who has not finished onboarding has no birth date yet,
 * so the age is unknown: paid features stay closed until onboarding, even if the app was closed mid-sign-up.
 * Such users are not backfilled (an invented birth date would skip the consent rule); the app sends them to
 * onboarding from `onboardingRequired` (social login, `GET /me`) or the 403 ONBOARDING_REQUIRED.
 */
export function assertPaidFeatureAllowed(user: PaidFeatureUser, now = new Date()): void {
  if (UNGATED_ACCOUNT_TYPES.includes(user.accountType)) return;
  if (user.onboardingCompletedAt === null) throw new OnboardingRequiredException();
  if (guardianConsentRequired(user, now)) throw new GuardianConsentRequiredException();
}

export type GuardianConsentView = {
  /** True while the user is under 14 (KST). */
  underAge: boolean;
  status: GuardianConsentStatus;
  /** True when paid features are blocked by the consent rule right now. */
  required: boolean;
};

export function guardianConsentView(user: PaidFeatureUser, now = new Date()): GuardianConsentView {
  const status = (GUARDIAN_CONSENT_STATUSES as readonly string[]).includes(user.guardianConsentStatus)
    ? (user.guardianConsentStatus as GuardianConsentStatus)
    : 'NONE';
  return {
    underAge: isUnderConsentAge(user.birthDate, now),
    status,
    required: guardianConsentRequired(user, now),
  };
}
