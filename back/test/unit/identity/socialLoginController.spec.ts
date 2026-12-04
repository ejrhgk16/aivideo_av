import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidSocialLoginInputException } from '../../../src/common/error/error.customExceptions.js';
import { SocialLoginController } from '../../../src/identity/socialLoginController.js';

const redirectUri = 'http://localhost:8081/auth/callback';
const verifier = 'v'.repeat(43);

function setup() {
  const service = {
    authorize: vi.fn().mockResolvedValue({ authorizeUrl: 'https://provider/authorize', state: 'state' }),
    login: vi.fn().mockResolvedValue({ uuid: 'u', refreshToken: 'refresh', onboardingRequired: true }),
  };
  const response = {
    setHeader: vi.fn(), cookie: vi.fn(), redirect: vi.fn(),
    type: vi.fn().mockReturnThis(), send: vi.fn(),
  };
  const request = (headers: Record<string, string> = {}) => ({
    protocol: 'http',
    get: (name: string) => (name === 'host' ? 'localhost:3000' : headers[name]),
  });
  return { controller: new SocialLoginController(service as never), service, response, request };
}

describe('SocialLoginController', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('KAKAO_REST_API_KEY', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('passes an allow-listed redirect URI and PKCE challenge to the service', async () => {
    const { controller, service, response, request } = setup();
    await controller.authorize('kakao', { redirectUri, codeChallenge: 'c'.repeat(43) }, request() as never, response as never);
    expect(service.authorize).toHaveBeenCalledWith('kakao', { redirectUri, codeChallenge: 'c'.repeat(43) }, 'http://localhost:3000');
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('returns 404 for unknown providers', () => {
    const { controller, response, request } = setup();
    expect(() => controller.authorize('apple', { redirectUri }, request() as never, response as never)).toThrow(NotFoundException);
  });

  it.each([
    null,
    { redirectUri: 'https://evil.example/cb' },
    { redirectUri, codeChallenge: 'short' },
  ])('rejects invalid authorize input %o', (body) => {
    const { controller, service, response, request } = setup();
    expect(() => controller.authorize('google', body, request() as never, response as never)).toThrow(InvalidSocialLoginInputException);
    expect(service.authorize).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { code: '', state: 's', redirectUri },
    { code: 'c', state: ' ', redirectUri },
    { code: 'c', state: 's', redirectUri: 'http://localhost:9999/cb' },
    { code: 'c', state: 's', redirectUri, codeVerifier: 'bad verifier' },
  ])('rejects invalid login input %o', async (body) => {
    const { controller, service, response, request } = setup();
    await expect(controller.login('naver', body, request() as never, response as never)).rejects.toBeInstanceOf(InvalidSocialLoginInputException);
    expect(service.login).not.toHaveBeenCalled();
  });

  it.each(['google', 'kakao'])('requires PKCE for %s on both calls', async (provider) => {
    const { controller, service, response, request } = setup();
    expect(() => controller.authorize(provider, { redirectUri }, request() as never, response as never))
      .toThrow(InvalidSocialLoginInputException);
    await expect(controller.login(provider, { code: 'c', state: 's', redirectUri }, request() as never, response as never))
      .rejects.toBeInstanceOf(InvalidSocialLoginInputException);
    expect(service.authorize).not.toHaveBeenCalled();
    expect(service.login).not.toHaveBeenCalled();
  });

  it('lets Naver, which has no PKCE, through without it', async () => {
    const { controller, service, response, request } = setup();
    await controller.authorize('naver', { redirectUri }, request() as never, response as never);
    await controller.login('naver', { code: 'c', state: 's', redirectUri }, request() as never, response as never);
    expect(service.authorize).toHaveBeenCalledWith('naver', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    expect(service.login).toHaveBeenCalledWith('naver', { code: 'c', state: 's', redirectUri, codeVerifier: null });
  });

  it('returns refresh tokens in native mode and moves them to the cookie in web mode', async () => {
    const { controller, response, request } = setup();
    const body = { code: 'c', state: 's', redirectUri, codeVerifier: verifier };
    await expect(controller.login('google', body, request() as never, response as never))
      .resolves.toEqual({ uuid: 'u', refreshToken: 'refresh', onboardingRequired: true });

    const web = await controller.login('google', body, request({ origin: 'http://localhost:8081', 'x-auth-transport': 'cookie' }) as never, response as never);
    expect(web).toEqual({ uuid: 'u', onboardingRequired: true });
    expect(response.cookie).toHaveBeenCalledWith('auth.refreshToken', 'refresh', expect.any(Object));
  });

  it('rejects web mode from an unknown origin before calling the provider', async () => {
    const { controller, service, response, request } = setup();
    await expect(controller.login('google', { code: 'c', state: 's', redirectUri },
      request({ origin: 'https://evil.example', 'x-auth-transport': 'cookie' }) as never, response as never))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(service.login).not.toHaveBeenCalled();
  });

  it('forwards only OAuth result parameters to the native return URI', () => {
    const { controller, response } = setup();
    controller.callback({ code: 'abc', state: 's', extra: 'x', error: ['array'] }, response as never);
    expect(response.redirect).toHaveBeenCalledWith(302, 'aivideo-av://auth/callback?code=abc&state=s');
  });

  it('serves the dev consent page and redirects with a mock code or cancel error', () => {
    const { controller, response } = setup();
    controller.devAuthorize({ provider: 'kakao', redirect_uri: redirectUri, state: '"><script>' }, response as never);
    const html = response.send.mock.calls[0][0] as string;
    expect(html).toContain('&#34;&#62;&#60;script&#62;');
    expect(html).not.toContain('"><script>');

    controller.devAuthorize({ provider: 'kakao', redirect_uri: redirectUri, state: 's', mockUserId: 'tester1' }, response as never);
    expect(response.redirect).toHaveBeenLastCalledWith(302, `${redirectUri}?code=mock.tester1&state=s`);
    controller.devAuthorize({ provider: 'kakao', redirect_uri: redirectUri, state: 's', cancel: '1' }, response as never);
    expect(response.redirect).toHaveBeenLastCalledWith(302, `${redirectUri}?error=access_denied&state=s`);
    expect(() => controller.devAuthorize({ provider: 'kakao', redirect_uri: 'https://evil.example', state: 's', mockUserId: 'a' }, response as never))
      .toThrow(InvalidSocialLoginInputException);
  });

  it('hides the dev consent page when real keys are configured or outside development', () => {
    const { controller, response } = setup();
    vi.stubEnv('KAKAO_REST_API_KEY', 'real-key');
    expect(() => controller.devAuthorize({ provider: 'kakao', redirect_uri: redirectUri, state: 's' }, response as never)).toThrow(NotFoundException);
    vi.stubEnv('KAKAO_REST_API_KEY', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => controller.devAuthorize({ provider: 'kakao', redirect_uri: redirectUri, state: 's' }, response as never)).toThrow(NotFoundException);
  });
});
