import { HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AdRewardController } from '../../../src/economy/adRewardController.js';
import { PointController } from '../../../src/economy/pointController.js';
import { PublicCatalogController } from '../../../src/content/publicCatalogController.js';
import { SocialLoginController } from '../../../src/identity/socialLoginController.js';
import {
  RATE_LIMITS,
  RateLimit,
  RequestRateLimitGuard,
  type RequestRateLimit,
} from '../../../src/common/http/requestRateLimit.js';

function setup() {
  const guard = new RequestRateLimitGuard(new Reflector(), { get: () => undefined } as never);
  const call = async (
    limit: RequestRateLimit | undefined,
    request: { user?: { uuid: string }; query?: Record<string, unknown>; ip?: string } = {},
  ) => {
    class Target { handler() {} }
    if (limit) RateLimit(limit)(Target.prototype, 'handler', Object.getOwnPropertyDescriptor(Target.prototype, 'handler')!);
    const response = { setHeader: vi.fn() };
    const context = {
      getHandler: () => Target.prototype.handler,
      switchToHttp: () => ({
        getRequest: () => ({ query: {}, ip: '10.0.0.1', socket: { remoteAddress: '10.0.0.1' }, headers: {}, ...request }),
        getResponse: () => response,
      }),
    };
    try {
      return { allowed: await guard.canActivate(context as never), response };
    } catch (error) {
      return { error: error as HttpException, response };
    }
  };
  return { call };
}

const limit = (overrides: Partial<RequestRateLimit> = {}): RequestRateLimit => ({
  bucket: 'test', limit: 2, windowSeconds: 60, by: 'user', ...overrides,
});

describe('RequestRateLimitGuard', () => {
  it('lets unmarked handlers through', async () => {
    const { call } = setup();
    expect(await call(undefined)).toMatchObject({ allowed: true });
  });

  it('answers 429 with Retry-After once a user is over the limit, per user', async () => {
    const { call } = setup();
    const alice = { user: { uuid: 'alice' } };
    const rule = limit();
    expect(await call(rule, alice)).toMatchObject({ allowed: true });
    expect(await call(rule, alice)).toMatchObject({ allowed: true });
    const refused = await call(rule, alice);
    expect(refused.error?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(refused.response.setHeader).toHaveBeenCalledWith('Retry-After', '60');
    expect(await call(rule, { user: { uuid: 'bob' } })).toMatchObject({ allowed: true });
  });

  it('counts per IP, and per IP for a user limit on a request without a user', async () => {
    const { call } = setup();
    const rule = limit({ by: 'ip', limit: 1 });
    expect(await call(rule, { ip: '10.0.0.5' })).toMatchObject({ allowed: true });
    expect((await call(rule, { ip: '10.0.0.5', user: { uuid: 'alice' } })).error).toBeInstanceOf(HttpException);
    expect(await call(rule, { ip: '10.0.0.6' })).toMatchObject({ allowed: true });

    const userRule = limit({ bucket: 'anon', limit: 1 });
    expect(await call(userRule, { ip: '10.0.0.7' })).toMatchObject({ allowed: true });
    expect((await call(userRule, { ip: '10.0.0.7' })).error).toBeInstanceOf(HttpException);
  });

  it('counts search only when the list call carries a search term', async () => {
    const { call } = setup();
    const rule = { ...RATE_LIMITS.search, limit: 1 };
    for (let index = 0; index < 5; index += 1)
      expect(await call(rule, { query: { q: '  ' } })).toMatchObject({ allowed: true });
    expect(await call(rule, { query: { q: '로맨스' } })).toMatchObject({ allowed: true });
    expect((await call(rule, { query: { q: '로맨스' } })).error).toBeInstanceOf(HttpException);
    expect(await call(rule, { query: {} })).toMatchObject({ allowed: true });
  });

  it('is on ad claim start, episode purchase, search and both social login calls', () => {
    const reflector = new Reflector();
    const marked = (target: object, name: string) => reflector.get('requestRateLimit', (target as Record<string, unknown>)[name] as never);
    expect(marked(AdRewardController.prototype, 'startClaim')).toBe(RATE_LIMITS.adClaimStart);
    expect(marked(PointController.prototype, 'purchaseSingle')).toBe(RATE_LIMITS.episodePurchase);
    expect(marked(PublicCatalogController.prototype, 'listDramas')).toBe(RATE_LIMITS.search);
    expect(marked(SocialLoginController.prototype, 'authorize')).toBe(RATE_LIMITS.socialLogin);
    expect(marked(SocialLoginController.prototype, 'login')).toBe(RATE_LIMITS.socialLogin);
    expect(marked(AdRewardController.prototype, 'completeClaim')).toBeUndefined();
  });
});
