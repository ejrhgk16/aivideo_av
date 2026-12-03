import {
  createPkce,
  requestAuthorizeUrl,
  type PendingSocialLogin,
  type SocialLogin,
  type SocialLoginResponse,
  type SocialProviderKey,
} from './socialLogin';

const pendingKey = 'auth.socialPending';

/** Web: full-page redirect to the provider; `/auth/callback` finishes with the attempt kept in sessionStorage. */
export async function beginSocialLogin(provider: SocialProviderKey, _socialLogin: SocialLogin): Promise<SocialLoginResponse | 'redirecting'> {
  const redirectUri = `${window.location.origin}/auth/callback`;
  const pkce = await createPkce();
  const { authorizeUrl, state } = await requestAuthorizeUrl(provider, { redirectUri, codeChallenge: pkce.challenge });
  const pending: PendingSocialLogin = { provider, state, redirectUri, codeVerifier: pkce.verifier };
  window.sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  window.location.assign(authorizeUrl);
  return 'redirecting';
}

/** Reads and removes the pending attempt so a callback URL can be used only once. */
export function takePendingSocialLogin(): PendingSocialLogin | null {
  try {
    const raw = window.sessionStorage.getItem(pendingKey);
    window.sessionStorage.removeItem(pendingKey);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Partial<PendingSocialLogin>;
    if (!['google', 'kakao', 'naver'].includes(value.provider ?? '') || typeof value.state !== 'string' ||
        typeof value.redirectUri !== 'string' || typeof value.codeVerifier !== 'string') {
      return null;
    }
    return value as PendingSocialLogin;
  } catch {
    return null;
  }
}
