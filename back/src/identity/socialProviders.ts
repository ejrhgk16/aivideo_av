import {
  SocialLoginFailedException,
  SocialProviderErrorException,
} from '../common/error/error.customExceptions.js';
import type { SocialProvider } from './entities/index.js';
import { isDevelopment, isLocalEnvironment } from '../common/runtimeEnv.js';

export const socialProviderKeys = ['google', 'kakao', 'naver'] as const;
export type SocialProviderKey = (typeof socialProviderKeys)[number];

export const providerColumnValue: Record<SocialProviderKey, SocialProvider> = {
  google: 'GOOGLE',
  kakao: 'KAKAO',
  naver: 'NAVER',
};

export type SocialProfile = { providerUserId: string; nickname: string | null };
export type ProviderMode = 'real' | 'mock' | 'unavailable';

type Env = NodeJS.ProcessEnv;
type Credentials = { clientId: string; clientSecret: string | null };

const providerTimeoutMs = 10000;
const mockCodePattern = /^mock\.([A-Za-z0-9_-]{1,64})$/;
export const mockUserIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

const defaultDevelopmentRedirectUris = [
  'http://localhost:8081/auth/callback',
  'http://localhost:3000/auth/social/callback',
];

function value(env: Env, key: string): string | null {
  const raw = env[key]?.trim();
  return raw ? raw : null;
}

function credentials(provider: SocialProviderKey, env: Env): Credentials | null {
  if (provider === 'google') {
    const clientId = value(env, 'GOOGLE_CLIENT_ID');
    const clientSecret = value(env, 'GOOGLE_CLIENT_SECRET');
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  if (provider === 'kakao') {
    const clientId = value(env, 'KAKAO_REST_API_KEY');
    return clientId ? { clientId, clientSecret: value(env, 'KAKAO_CLIENT_SECRET') } : null;
  }
  const clientId = value(env, 'NAVER_CLIENT_ID');
  const clientSecret = value(env, 'NAVER_CLIENT_SECRET');
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Real keys win. Without keys only NODE_ENV=development falls back to the local mock provider. */
export function providerMode(provider: SocialProviderKey, env: Env = process.env): ProviderMode {
  if (credentials(provider, env) !== null) return 'real';
  return isDevelopment(env) ? 'mock' : 'unavailable';
}

export function allowedRedirectUris(env: Env = process.env): string[] {
  const configured = env.SOCIAL_REDIRECT_URIS;
  if (configured === undefined) {
    return isLocalEnvironment(env) ? defaultDevelopmentRedirectUris : [];
  }
  return configured.split(',').map((uri) => uri.trim()).filter(Boolean);
}

export function nativeReturnUri(env: Env = process.env): string {
  return value(env, 'SOCIAL_NATIVE_RETURN_URI') ?? 'aivideo-av://auth/callback';
}

export type AuthorizeInput = { redirectUri: string; state: string; codeChallenge: string | null };

export function buildAuthorizeUrl(
  provider: SocialProviderKey,
  input: AuthorizeInput,
  apiOrigin: string,
  env: Env = process.env,
): string {
  const creds = credentials(provider, env);
  if (creds === null) {
    const url = new URL('/auth/social/dev/authorize', apiOrigin);
    url.searchParams.set('provider', provider);
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('state', input.state);
    return url.toString();
  }

  const base = {
    google: 'https://accounts.google.com/o/oauth2/v2/auth',
    kakao: 'https://kauth.kakao.com/oauth/authorize',
    naver: 'https://nid.naver.com/oauth2.0/authorize',
  }[provider];
  const url = new URL(base);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', creds.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  if (provider === 'google') url.searchParams.set('scope', 'openid profile');
  // Naver has no PKCE; Google documents it and Kakao accepts it on the REST authorize endpoint.
  if (provider !== 'naver' && input.codeChallenge !== null) {
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url.toString();
}

export type ExchangeInput = { code: string; redirectUri: string; state: string; codeVerifier: string | null };

async function requestJson(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(providerTimeoutMs) });
  } catch {
    throw new SocialProviderErrorException();
  }
  if (response.status >= 500) throw new SocialProviderErrorException();
  if (!response.ok) throw new SocialLoginFailedException();
  try {
    const body: unknown = await response.json();
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body as Record<string, unknown>;
  } catch {
    throw new SocialProviderErrorException();
  }
}

function accessTokenOf(body: Record<string, unknown>): string {
  if (typeof body.error === 'string') throw new SocialLoginFailedException();
  if (typeof body.access_token !== 'string' || !body.access_token) throw new SocialProviderErrorException();
  return body.access_token;
}

function nickname(candidate: unknown): string | null {
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim().slice(0, 50) : null;
}

function providerUserId(candidate: unknown): string {
  const id = typeof candidate === 'number' && Number.isSafeInteger(candidate) ? String(candidate) : candidate;
  if (typeof id !== 'string' || !id || id.length > 191) throw new SocialProviderErrorException();
  return id;
}

export async function fetchSocialProfile(
  provider: SocialProviderKey,
  input: ExchangeInput,
  env: Env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<SocialProfile> {
  const creds = credentials(provider, env);
  if (creds === null) {
    const match = mockCodePattern.exec(input.code);
    if (!match) throw new SocialLoginFailedException();
    return { providerUserId: `mock:${match[1]}`, nickname: `${provider} ${match[1]}`.slice(0, 50) };
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: creds.clientId,
    code: input.code,
    redirect_uri: input.redirectUri,
  });
  if (creds.clientSecret !== null) form.set('client_secret', creds.clientSecret);
  if (provider === 'naver') form.set('state', input.state);
  else if (input.codeVerifier !== null) form.set('code_verifier', input.codeVerifier);

  const tokenUrl = {
    google: 'https://oauth2.googleapis.com/token',
    kakao: 'https://kauth.kakao.com/oauth/token',
    naver: 'https://nid.naver.com/oauth2.0/token',
  }[provider];
  const token = accessTokenOf(await requestJson(fetcher, tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: form.toString(),
  }));

  const profileUrl = {
    google: 'https://openidconnect.googleapis.com/v1/userinfo',
    kakao: 'https://kapi.kakao.com/v2/user/me',
    naver: 'https://openapi.naver.com/v1/nid/me',
  }[provider];
  const profile = await requestJson(fetcher, profileUrl, { headers: { Authorization: `Bearer ${token}` } });

  if (provider === 'google') {
    return { providerUserId: providerUserId(profile.sub), nickname: nickname(profile.name) };
  }
  if (provider === 'kakao') {
    const properties = profile.properties as Record<string, unknown> | undefined;
    return { providerUserId: providerUserId(profile.id), nickname: nickname(properties?.nickname) };
  }
  if (profile.resultcode !== '00') throw new SocialLoginFailedException();
  const response = profile.response as Record<string, unknown> | undefined;
  return { providerUserId: providerUserId(response?.id), nickname: nickname(response?.nickname) };
}
