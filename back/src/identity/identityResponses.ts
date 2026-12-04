export type SessionFields = {
  uuid: string;
  displayName: string | null;
  accountType: string;
  availablePoints: number;
  accessToken: string;
  expiresIn: number;
};

export type NativeSessionResponse = SessionFields & {
  refreshToken: string;
};

export type WebSessionResponse = Omit<NativeSessionResponse, 'refreshToken'>;

export type SocialSessionResponse = NativeSessionResponse & {
  onboardingRequired: boolean;
};

export type GuardianConsentResponse = {
  /** True while the user is under 14 (KST, 만 나이). */
  underAge: boolean;
  status: 'NONE' | 'PENDING' | 'GRANTED';
  /** True when purchase and ad rewards are blocked right now (under 14 and not GRANTED). */
  required: boolean;
};

export type OnboardingResponse = {
  birthDate: string;
  onboardingCompletedAt: string;
  guardianConsent: GuardianConsentResponse;
};

export type MeResponse = {
  uuid: string;
  displayName: string | null;
  accountType: string;
  birthDate: string | null;
  onboardingRequired: boolean;
  guardianConsent: GuardianConsentResponse;
};
