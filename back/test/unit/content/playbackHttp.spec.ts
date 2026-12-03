import { type INestApplication, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { InvalidTokenException } from '../../../src/common/error/error.customExceptions.js';
import { AllExceptionFilter } from '../../../src/common/error/error.filter.js';
import { PublicCatalogController } from '../../../src/content/publicCatalogController.js';
import { PublicCatalogService } from '../../../src/content/publicCatalogService.js';
import { OptionalJwtAuthGuard } from '../../../src/identity/optionalJwtAuthGuard.js';

type PlaybackRow = { pricePoints: number; userId: number | null; entitlementId: number | null };

const ENTITLED = 'entitled-user';
const UNENTITLED = 'unentitled-user';

// Real service rules behind the Nest HTTP pipeline; DB rows, JWT verification, and the S3 signer are stubbed.
function episodeRepository(rows: Record<string, PlaybackRow>) {
  return {
    createQueryBuilder: () => {
      const params: Record<string, unknown> = {};
      const query = {
        innerJoin: () => query,
        leftJoin: (_entity: unknown, _alias: string, _condition: string, values?: Record<string, unknown>) => {
          Object.assign(params, values);
          return query;
        },
        select: () => query,
        addSelect: () => query,
        where: (_condition: string, values?: Record<string, unknown>) => { Object.assign(params, values); return query; },
        andWhere: () => query,
        orderBy: () => query,
        limit: () => query,
        getRawMany: async () => [],
        getRawOne: async () => {
          const row = rows[String(params.episodeUuid)];
          if (!row) return undefined;
          const userId = params.userUuid === ENTITLED ? 1 : params.userUuid === UNENTITLED ? 2 : null;
          return {
            storageKey: 'episode.mp4', videoUuid: 'video', isSaved: 0, title: null, episodeNumber: 1, durationMs: 1000,
            pricePoints: row.pricePoints, userId,
            entitlementId: userId === 1 && row.pricePoints > 0 ? 10 : null,
          };
        },
      };
      return query;
    },
  };
}

describe('playback HTTP responses in production', () => {
  let app: INestApplication;
  let baseUrl: string;
  const signer = { createSignedGetUrl: vi.fn(async (key: string) => `https://signed.example/${key}?X-Amz-Expires=3600`) };
  const sessions = { issue: vi.fn(async () => '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a') };

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const rows = { free: { pricePoints: 0 }, paid: { pricePoints: 30 } } as Record<string, PlaybackRow>;
    const repo = () => ({});
    const service = new PublicCatalogService(
      repo() as never, repo() as never, repo() as never, repo() as never, repo() as never, repo() as never,
      episodeRepository(rows) as never, repo() as never, signer as never, sessions as never,
    );
    const moduleRef = await Test.createTestingModule({
      controllers: [PublicCatalogController],
      providers: [{ provide: PublicCatalogService, useValue: service }],
    })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => Request & { user?: { uuid: string } } } }) => {
          const request = context.switchToHttp().getRequest();
          const header = request.headers.authorization;
          if (header === undefined) return true;
          if (header !== `Bearer ${ENTITLED}` && header !== `Bearer ${UNENTITLED}`) throw new InvalidTokenException();
          request.user = { uuid: header.slice('Bearer '.length) };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterEach(() => {
    signer.createSignedGetUrl.mockClear();
    sessions.issue.mockClear();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  const get = (path: string, user?: string) =>
    fetch(`${baseUrl}${path}`, user ? { headers: { authorization: `Bearer ${user}` } } : undefined);

  it('returns signed URLs with Cache-Control: no-store for allowed requests', async () => {
    for (const [path, user] of [['/episodes/free/playback', undefined], ['/episodes/paid/playback', ENTITLED]] as const) {
      const response = await get(path, user);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = await response.json();
      expect(body.url).toBe('https://signed.example/episode.mp4?X-Amz-Expires=3600');
      expect(body.playbackSessionId).toBe('9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a');
    }
    expect(Reflect.getMetadata(HEADERS_METADATA, PublicCatalogController.prototype.getDramaPreviewPlayback))
      .toEqual([{ name: 'Cache-Control', value: 'no-store' }]);
  });

  it.each([
    ['anonymous locked episode', '/episodes/paid/playback', undefined, 401, 'AUTH_INVALID_TOKEN'],
    ['authenticated without purchase', '/episodes/paid/playback', UNENTITLED, 403, 'EPISODE_ACCESS_DENIED'],
    ['unpublished or missing episode', '/episodes/hidden/playback', ENTITLED, 404, 'HTTP_NOT_FOUND'],
    ['invalid Authorization', '/episodes/free/playback', 'forged', 401, 'AUTH_INVALID_TOKEN'],
  ])('still blocks %s', async (_name, path, user, status, errorCode) => {
    const response = await get(path, user);

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ errorCode, statusCode: status });
    expect(signer.createSignedGetUrl).not.toHaveBeenCalled();
    expect(sessions.issue).not.toHaveBeenCalled();
  });

  it('returns the documented 503 when signing is unavailable', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    signer.createSignedGetUrl.mockRejectedValueOnce(new ServiceUnavailableException());

    const response = await get('/episodes/free/playback');

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ errorCode: 'HTTP_SERVICE_UNAVAILABLE', statusCode: 503 });
    expect(sessions.issue).not.toHaveBeenCalled();
  });
});
