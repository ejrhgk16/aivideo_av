import { RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PointController } from '../../../src/economy/pointController.js';
import { JwtAuthGuard } from '../../../src/identity/jwtAuthGuard.js';

const userUuid = '00000010-0000-4000-8000-000000000001';
const episodeUuid = '00000020-0000-4000-8000-000000000001';

function createController() {
  const pointService = {
    purchaseSingle: vi.fn().mockResolvedValue({ episodeUuid, entitlementUuid: null, chargedPoints: 0, availablePoints: 0 }),
  };
  return { controller: new PointController(pointService as never), pointService };
}

describe('PointController', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['production', undefined])('purchases with the authenticated user when NODE_ENV=%s', async (nodeEnv) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    const { controller, pointService } = createController();
    await controller.purchaseSingle({ user: { uuid: userUuid } } as never, 'bad-episode');
    expect(pointService.purchaseSingle).toHaveBeenCalledWith(userUuid, 'bad-episode');
  });

  it('exposes only the purchase POST with explicit 200 status and no point increase or decrease route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PointController)).toBe('me');
    const handler = PointController.prototype.purchaseSingle;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('episodes/:episodeUuid/purchaseSingle');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200);
    expect(PointController.prototype).not.toHaveProperty('increase');
    expect(PointController.prototype).not.toHaveProperty('decrease');
    expect(Reflect.getMetadata('__exceptionFilters__', PointController)).toBeUndefined();
    expect(Reflect.getMetadata('__guards__', PointController)).toEqual([JwtAuthGuard]);
  });
});
