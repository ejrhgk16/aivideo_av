import { describe, expect, it, vi } from 'vitest';
import {
  SocialLoginFailedException,
  SocialProviderErrorException,
} from '../../../src/common/error/error.customExceptions.js';
import {
  allowedRedirectUris,
  buildAuthorizeUrl,
  fetchSocialProfile,
  nativeReturnUri,
  providerMode,
} from '../../../src/identity/socialProviders.js';

const redirectUri = 'http://localhost:8081/auth/callback';
const challenge = 'c'.repeat(43);
const exchange = { code: 'auth-code', redirectUri, state: 'signed-state', codeVerifier: 'v'.repeat(43) };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('provider mode and allow-lists', () => {
  it('uses real keys when present and the mock only in development without keys', () => {
    expect(providerMode('google', { NODE_ENV: 'production', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })).toBe('real');
    expect(providerMode('google', { NODE_ENV: 'development', GOOGLE_CLIENT_ID: 'id' })).toBe('mock');
    expect(providerMode('kakao', { NODE_ENV: 'development', KAKAO_REST_API_KEY: 'rest' })).toBe('real');
    expect(providerMode('naver', { NODE_ENV: 'development' })).toBe('mock');
    expect(providerMode('naver', {})).toBe('unavailable');
    expect(providerMode('naver', { NODE_ENV: 'test' })).toBe('unavailable');
    expect(providerMode('naver', { NODE_ENV: 'production', NAVER_CLIENT_ID: ' ', NAVER_CLIENT_SECRET: 's' })).toBe('unavailable');
  });

  it('defaults redirect URIs only in development or test and parses the configured list', () => {
    expect(allowedRedirectUris({ NODE_ENV: 'development' })).toContain(redirectUri);
    expect(allowedRedirectUris({ NODE_ENV: 'production' })).toEqual([]);
    expect(allowedRedirectUris({})).toEqual([]);
    expect(allowedRedirectUris({ SOCIAL_REDIRECT_URIS: ' https://a.example/cb , ,https://b.example/cb' }))
      .toEqual(['https://a.example/cb', 'https://b.example/cb']);
    expect(nativeReturnUri({})).toBe('aivideo-av://auth/callback');
    expect(nativeReturnUri({ SOCIAL_NATIVE_RETURN_URI: 'exp://192.168.0.2:8081/--/auth/callback' }))
      .toBe('exp://192.168.0.2:8081/--/auth/callback');
  });
});

describe('buildAuthorizeUrl', () => {
  it('points the mock provider to the API dev consent page', () => {
    const url = new URL(buildAuthorizeUrl('kakao', { redirectUri, state: 's', codeChallenge: challenge }, 'http://localhost:3000', {}));
    expect(url.origin + url.pathname).toBe('http://localhost:3000/auth/social/dev/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({ provider: 'kakao', redirect_uri: redirectUri, state: 's' });
  });

  it('adds PKCE for Google and Kakao but not Naver', () => {
    const env = {
      GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', KAKAO_REST_API_KEY: 'k', NAVER_CLIENT_ID: 'n', NAVER_CLIENT_SECRET: 'ns',
    };
    const google = new URL(buildAuthorizeUrl('google', { redirectUri, state: 's', codeChallenge: challenge }, 'http://api', env));
    expect(google.origin).toBe('https://accounts.google.com');
    expect(google.searchParams.get('client_id')).toBe('g');
    expect(google.searchParams.get('scope')).toBe('openid profile');
    expect(google.searchParams.get('code_challenge_method')).toBe('S256');
    const kakao = new URL(buildAuthorizeUrl('kakao', { redirectUri, state: 's', codeChallenge: challenge }, 'http://api', env));
    expect(kakao.searchParams.get('code_challenge')).toBe(challenge);
    expect(kakao.searchParams.has('scope')).toBe(false);
    const naver = new URL(buildAuthorizeUrl('naver', { redirectUri, state: 's', codeChallenge: challenge }, 'http://api', env));
    expect(naver.origin).toBe('https://nid.naver.com');
    expect(naver.searchParams.has('code_challenge')).toBe(false);
    expect(naver.searchParams.get('state')).toBe('s');
  });
});

describe('fetchSocialProfile', () => {
  it('maps mock codes to stable mock ids and rejects other codes', async () => {
    await expect(fetchSocialProfile('google', { ...exchange, code: 'mock.tester1' }, {}))
      .resolves.toEqual({ providerUserId: 'mock:tester1', nickname: 'google tester1' });
    await expect(fetchSocialProfile('google', exchange, {})).rejects.toBeInstanceOf(SocialLoginFailedException);
  });

  it('exchanges a Google code with secret and verifier, then reads the userinfo subject', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({ access_token: 'at' }))
      .mockResolvedValueOnce(json({ sub: '1234', name: '홍길동' }));
    const profile = await fetchSocialProfile('google', exchange, { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs' }, fetcher);

    expect(profile).toEqual({ providerUserId: '1234', nickname: '홍길동' });
    const form = new URLSearchParams(fetcher.mock.calls[0][1].body as string);
    expect(fetcher.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(form)).toMatchObject({
      grant_type: 'authorization_code', client_id: 'g', client_secret: 'gs', code: 'auth-code', redirect_uri: redirectUri, code_verifier: exchange.codeVerifier,
    });
    expect(fetcher.mock.calls[1][1].headers).toEqual({ Authorization: 'Bearer at' });
  });

  it('reads the numeric Kakao id and omits an absent client secret', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({ access_token: 'at' }))
      .mockResolvedValueOnce(json({ id: 987654321, properties: { nickname: '카카오' } }));
    await expect(fetchSocialProfile('kakao', exchange, { KAKAO_REST_API_KEY: 'k' }, fetcher))
      .resolves.toEqual({ providerUserId: '987654321', nickname: '카카오' });
    expect(new URLSearchParams(fetcher.mock.calls[0][1].body as string).has('client_secret')).toBe(false);
  });

  it('sends state to Naver and treats its 200 error bodies as login failures', async () => {
    const env = { NAVER_CLIENT_ID: 'n', NAVER_CLIENT_SECRET: 'ns' };
    const ok = vi.fn()
      .mockResolvedValueOnce(json({ access_token: 'at' }))
      .mockResolvedValueOnce(json({ resultcode: '00', response: { id: 'naver-id' } }));
    await expect(fetchSocialProfile('naver', exchange, env, ok)).resolves.toEqual({ providerUserId: 'naver-id', nickname: null });
    const form = new URLSearchParams(ok.mock.calls[0][1].body as string);
    expect(form.get('state')).toBe('signed-state');
    expect(form.has('code_verifier')).toBe(false);

    const rejected = vi.fn().mockResolvedValueOnce(json({ error: 'invalid_request', error_description: 'no' }));
    await expect(fetchSocialProfile('naver', exchange, env, rejected)).rejects.toBeInstanceOf(SocialLoginFailedException);
  });

  it('distinguishes rejected codes from provider outages', async () => {
    const env = { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs' };
    await expect(fetchSocialProfile('google', exchange, env, vi.fn().mockResolvedValue(json({ error: 'invalid_grant' }, 400))))
      .rejects.toBeInstanceOf(SocialLoginFailedException);
    await expect(fetchSocialProfile('google', exchange, env, vi.fn().mockResolvedValue(json({}, 503))))
      .rejects.toBeInstanceOf(SocialProviderErrorException);
    await expect(fetchSocialProfile('google', exchange, env, vi.fn().mockRejectedValue(new TypeError('network'))))
      .rejects.toBeInstanceOf(SocialProviderErrorException);
    await expect(fetchSocialProfile('google', exchange, env, vi.fn().mockResolvedValue(new Response('not json'))))
      .rejects.toBeInstanceOf(SocialProviderErrorException);
  });
});
