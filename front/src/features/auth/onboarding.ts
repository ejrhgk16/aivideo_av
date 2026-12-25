import { apiRequest } from '../user/sessionClient';
import type { GuardianConsent } from '../user/guardianConsent';

/** Versions of the onboarding documents shown on screen. The server accepts only its current versions. */
export const TERMS_VERSIONS = { TERMS: '2026-12-01', PRIVACY: '2026-12-01' } as const;

export type OnboardingResponse = { birthDate: string; onboardingCompletedAt: string; guardianConsent: GuardianConsent };

/** birthDate is YYYY-MM-DD. Agreements always carry every required document at its current version. */
export function completeOnboarding(birthDate: string): Promise<OnboardingResponse> {
  return apiRequest<OnboardingResponse>('/me/onboarding', {
    auth: 'required',
    method: 'POST',
    json: {
      birthDate,
      agreements: [
        { type: 'TERMS', version: TERMS_VERSIONS.TERMS },
        { type: 'PRIVACY', version: TERMS_VERSIONS.PRIVACY },
      ],
    },
  });
}
