import { createHash } from 'node:crypto';
import {
  completeSocialCallback,
  createPkce,
  requestAuthorizeUrl,
  requestSocialLogin,
  SocialCallbackError,
  SocialLoginCancelledError,
  type PendingSocialLogin,
  type SocialLoginResponse,
} from '../../src/features/auth/socialLogin';
import { createSessionClient } from '../../src/features/user/sessionClient';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: (count: number) => new Uint8Array(require('node:crypto').randomBytes(count)),
  digestStringAsync: async (_algorithm: string, data: string) => require('node:crypto').createHash('sha256').update(data).digest('base64'),
}));

const session: SocialLoginResponse = {
  uuid: 'member-uuid',
  displayName: null,
  accountType: 'MEMBER',
  availablePoints: 0,
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresIn: 900,
  onboardingRequired: true,
};
const pending: PendingSocialLogin = {
  provider: 'kakao',
  state: 'signed-state',
  redirectUri: 'http://localhost:8081/auth/callback',
  codeVerifier: 'a'.repeat(64),
};

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

let restoreBaseUrl: string | undefined;
beforeEach(() => {
  restoreBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://api.test';
});
afterEach(() => {
  if (restoreBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = restoreBaseUrl;
});

test('PKCE verifier uses unreserved characters and the challenge is its base64url SHA-256', async () => {
  const { verifier, challenge } = await createPkce();
  expect(verifier).toMatch(/^[0-9a-f]{64}$/);
  expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  expect((await createPkce()).verifier).not.toBe(verifier);
});

test('authorize and login requests use the documented paths, bodies and web cookie transport', async () => {
  const fetcher = jest.fn()
    .mockResolvedValueOnce(response({ authorizeUrl: 'https://kauth.kakao.com/x', state: 's' }))
    .mockResolvedValueOnce(response(session))
    .mockResolvedValueOnce(response(session));
  await expect(requestAuthorizeUrl('kakao', { redirectUri: pending.redirectUri, codeChallenge: 'c' }, fetcher))
    .resolves.toEqual({ authorizeUrl: 'https://kauth.kakao.com/x', state: 's' });
  expect(fetcher.mock.calls[0][0]).toBe('http://api.test/auth/social/kakao/authorize');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ redirectUri: pending.redirectUri, codeChallenge: 'c' });

  const input = { code: 'code', state: 's', redirectUri: pending.redirectUri, codeVerifier: null };
  await requestSocialLogin('naver', input, fetcher);
  expect(fetcher.mock.calls[1][0]).toBe('http://api.test/auth/social/naver');
  expect(fetcher.mock.calls[1][1].credentials).toBeUndefined();
  await requestSocialLogin('naver', input, fetcher, 'cookie');
  expect(fetcher.mock.calls[2][1]).toMatchObject({ credentials: 'include', headers: { 'X-Auth-Transport': 'cookie' } });
});

test('callback completion checks cancel, missing code and state mismatch before exchanging', async () => {
  const socialLogin = jest.fn().mockResolvedValue(session);
  await expect(completeSocialCallback(pending, { error: 'access_denied', state: pending.state }, socialLogin))
    .rejects.toBeInstanceOf(SocialLoginCancelledError);
  await expect(completeSocialCallback(pending, { state: pending.state }, socialLogin)).rejects.toBeInstanceOf(SocialCallbackError);
  await expect(completeSocialCallback(pending, { code: 'c', state: 'other' }, socialLogin)).rejects.toBeInstanceOf(SocialCallbackError);
  expect(socialLogin).not.toHaveBeenCalled();

  await expect(completeSocialCallback(pending, { code: 'c', state: pending.state }, socialLogin)).resolves.toBe(session);
  expect(socialLogin).toHaveBeenCalledWith('kakao', {
    code: 'c', state: pending.state, redirectUri: pending.redirectUri, codeVerifier: pending.codeVerifier,
  });
});

test('session client stores the native refresh token from a social login and exposes the member', async () => {
  const written: string[] = [];
  const socialLoginRequest = jest.fn().mockResolvedValue(session);
  const client = createSessionClient({
    baseUrl: 'http://api.test',
    storage: { read: async () => null, write: async (token) => { written.push(token); }, remove: async () => {} },
    fetcher: jest.fn().mockResolvedValue(response(null, 204)),
    socialLoginRequest,
  });
  const input = { code: 'c', state: 's', redirectUri: pending.redirectUri, codeVerifier: null };

  await expect(client.socialLogin('google', input)).resolves.toBe(session);
  expect(socialLoginRequest).toHaveBeenCalledWith('google', input, expect.any(Function), 'body');
  expect(written).toEqual(['refresh-1']);
  expect(client.getUserSessionState()).toMatchObject({
    user: { uuid: 'member-uuid', displayName: null, accountType: 'MEMBER' }, points: 0, accessToken: 'access-1',
  });
});

describe('web pending attempt', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        sessionStorage: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => { store.set(key, value); },
          removeItem: (key: string) => { store.delete(key); },
        },
      },
    });
  });
  afterEach(() => { delete (globalThis as { window?: unknown }).window; });

  test('is read once and ignored when malformed', () => {
    const { takePendingSocialLogin } = jest.requireActual('../../src/features/auth/socialLoginFlow.web') as
      typeof import('../../src/features/auth/socialLoginFlow.web');
    store.set('auth.socialPending', JSON.stringify(pending));
    expect(takePendingSocialLogin()).toEqual(pending);
    expect(takePendingSocialLogin()).toBeNull();

    store.set('auth.socialPending', JSON.stringify({ ...pending, provider: 'apple' }));
    expect(takePendingSocialLogin()).toBeNull();
    store.set('auth.socialPending', '{');
    expect(takePendingSocialLogin()).toBeNull();
    expect(store.size).toBe(0);
  });
});
