import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytes } from 'expo-crypto';
import { publicApiRequest } from '../../common/http/api';
import type { LoginResponse, RefreshTransport } from '../user/login';

export type SocialProviderKey = 'google' | 'kakao' | 'naver';

export type SocialLoginResponse = LoginResponse & { onboardingRequired: boolean };

export type SocialLoginInput = {
  code: string;
  state: string;
  redirectUri: string;
  codeVerifier: string | null;
};

/** One login attempt that must survive the provider round trip (web keeps it in sessionStorage). */
export type PendingSocialLogin = {
  provider: SocialProviderKey;
  state: string;
  redirectUri: string;
  codeVerifier: string;
};

export type SocialLogin = (provider: SocialProviderKey, input: SocialLoginInput) => Promise<SocialLoginResponse>;

export class SocialLoginCancelledError extends Error {
  constructor() {
    super('The social login was cancelled.');
    this.name = 'SocialLoginCancelledError';
  }
}

export class SocialCallbackError extends Error {
  constructor() {
    super('The social login callback did not match the pending request.');
    this.name = 'SocialCallbackError';
  }
}

export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  // 32 random bytes as hex = 64 characters from the RFC 7636 unreserved set.
  const verifier = Array.from(getRandomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 });
  return { verifier, challenge: digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
}

export function requestAuthorizeUrl(
  provider: SocialProviderKey,
  input: { redirectUri: string; codeChallenge: string },
  fetcher?: typeof fetch,
): Promise<{ authorizeUrl: string; state: string }> {
  return publicApiRequest(`/auth/social/${provider}/authorize`, { method: 'POST', json: input }, fetcher);
}

export function requestSocialLogin(
  provider: SocialProviderKey,
  input: SocialLoginInput,
  fetcher?: typeof fetch,
  transport: RefreshTransport = 'body',
): Promise<SocialLoginResponse> {
  return publicApiRequest<SocialLoginResponse>(`/auth/social/${provider}`, {
    method: 'POST',
    json: input,
    ...(transport === 'cookie' ? { credentials: 'include', headers: { 'X-Auth-Transport': 'cookie' } } : {}),
  }, fetcher);
}

/** Checks the provider redirect against the pending attempt and exchanges the code through the session client. */
export function completeSocialCallback(
  pending: PendingSocialLogin,
  params: { code?: string; state?: string; error?: string },
  socialLogin: SocialLogin,
): Promise<SocialLoginResponse> {
  if (params.error !== undefined) return Promise.reject(new SocialLoginCancelledError());
  if (!params.code || params.state !== pending.state) return Promise.reject(new SocialCallbackError());
  return socialLogin(pending.provider, {
    code: params.code,
    state: pending.state,
    redirectUri: pending.redirectUri,
    codeVerifier: pending.codeVerifier,
  });
}
