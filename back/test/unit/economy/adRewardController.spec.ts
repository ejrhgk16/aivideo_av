import { RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { AdMobSsvController, AdRewardController } from '../../../src/economy/adRewardController.js';
import { PointController } from '../../../src/economy/pointController.js';
import { JwtAuthGuard } from '../../../src/identity/jwtAuthGuard.js';
import { AdRewardSsvRejectedException } from '../../../src/common/error/error.customExceptions.js';

const userUuid = '00000010-0000-4000-8000-000000000001';

describe('AdRewardController', () => {
  it('exposes JWT-protected offer, claim start and completion routes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdRewardController)).toBe('me/ad-rewards');
    expect(Reflect.getMetadata('__guards__', AdRewardController)).toEqual([JwtAuthGuard]);
    const routes = [
      ['listOffers', '/', RequestMethod.GET, undefined],
      ['startClaim', ':offerUuid/claims', RequestMethod.POST, 201],
      ['completeClaim', 'claims/:claimUuid/complete', RequestMethod.POST, 200],
    ] as const;
    for (const [name, path, method, code] of routes) {
      const handler = AdRewardController.prototype[name];
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(code);
    }
  });

  it('uses only the authenticated user', async () => {
    const service = { startClaim: vi.fn().mockResolvedValue({}), completeClaim: vi.fn().mockResolvedValue({}) };
    const controller = new AdRewardController(service as never);
    await controller.startClaim({ user: { uuid: userUuid } } as never, 'offer');
    await controller.completeClaim({ user: { uuid: userUuid } } as never, 'claim');
    expect(service.startClaim).toHaveBeenCalledWith(userUuid, 'offer');
    expect(service.completeClaim).toHaveBeenCalledWith(userUuid, 'claim');
  });

  it('adds GET /me/points to the point controller', () => {
    const handler = PointController.prototype.getBalance;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('points');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
  });
});

describe('AdMobSsvController', () => {
  it('is public and passes the raw query string unchanged', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdMobSsvController)).toBe('ad-rewards/ssv');
    expect(Reflect.getMetadata('__guards__', AdMobSsvController)).toBeUndefined();
    const service = { handleAdMobCallback: vi.fn().mockResolvedValue({ result: 'GRANTED' }) };
    const controller = new AdMobSsvController(service as never);
    await controller.admob({ originalUrl: '/ad-rewards/ssv/admob?a=%2B1&b=c+d&signature=x&key_id=1' } as never);
    expect(service.handleAdMobCallback).toHaveBeenCalledWith('a=%2B1&b=c+d&signature=x&key_id=1');
    await controller.admob({ originalUrl: '/ad-rewards/ssv/admob' } as never);
    expect(service.handleAdMobCallback).toHaveBeenLastCalledWith('');
  });

  it('rethrows rejections after logging', async () => {
    const service = { handleAdMobCallback: vi.fn().mockRejectedValue(new AdRewardSsvRejectedException('unknown_claim')) };
    const controller = new AdMobSsvController(service as never);
    await expect(controller.admob({ originalUrl: '/ad-rewards/ssv/admob?x=1' } as never))
      .rejects.toBeInstanceOf(AdRewardSsvRejectedException);
  });
});
