import { apiRequest } from './sessionClient';

export type GuardianConsent = {
  underAge: boolean;
  status: 'NONE' | 'PENDING' | 'GRANTED';
  required: boolean;
};

export type PaidProfile = {
  uuid: string;
  onboardingRequired: boolean;
  guardianConsent: GuardianConsent;
};

export function getPaidProfile() {
  return apiRequest<PaidProfile>('/me', { auth: 'required' });
}

export function requestGuardianConsent() {
  return apiRequest<GuardianConsent>('/me/guardian-consent/request', { auth: 'required', method: 'POST' });
}
