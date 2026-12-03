import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import {
  completeSocialCallback,
  createPkce,
  requestAuthorizeUrl,
  SocialLoginCancelledError,
  type PendingSocialLogin,
  type SocialLogin,
  type SocialLoginResponse,
  type SocialProviderKey,
} from './socialLogin';

/**
 * Native: providers accept only http(s) redirect URIs, so they redirect to the API bounce
 * (`/auth/social/callback`), which forwards to the app scheme that the auth session waits for.
 */
export async function beginSocialLogin(provider: SocialProviderKey, socialLogin: SocialLogin): Promise<SocialLoginResponse | 'redirecting'> {
  const baseUrl = (process.env.EXPO_PUBLIC_API_BASE_URL ?? '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('EXPO_PUBLIC_API_BASE_URL must be set to log in.');
  const redirectUri = `${baseUrl}/auth/social/callback`;
  const pkce = await createPkce();
  const { authorizeUrl, state } = await requestAuthorizeUrl(provider, { redirectUri, codeChallenge: pkce.challenge });
  const pending: PendingSocialLogin = { provider, state, redirectUri, codeVerifier: pkce.verifier };

  const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, Linking.createURL('auth/callback'));
  if (result.type !== 'success') throw new SocialLoginCancelledError();
  const { queryParams } = Linking.parse(result.url);
  const param = (key: string) => {
    const value = queryParams?.[key];
    return typeof value === 'string' ? value : undefined;
  };
  return completeSocialCallback(pending, { code: param('code'), state: param('state'), error: param('error') }, socialLogin);
}

/** Native results are handled by beginSocialLogin; the callback route has nothing pending. */
export function takePendingSocialLogin(): PendingSocialLogin | null {
  return null;
}
