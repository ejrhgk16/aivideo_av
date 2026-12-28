import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AllExceptionFilter } from '../../../src/common/error/error.filter.js';
import { PublicMediaController } from '../../../src/content/publicMediaController.js';
import { S3VideoUrlService } from '../../../src/content/s3VideoUrlService.js';

describe('GET /media/images/*path', () => {
  let app: INestApplication;
  let baseUrl: string;
  const signer = {
    createSignedGetUrl: vi.fn(async (key: string) => `https://signed.example/${key}?X-Amz-Expires=3600`),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PublicMediaController],
      providers: [{ provide: S3VideoUrlService, useValue: signer }],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new AllExceptionFilter());
    await app.init();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('redirects public image keys to a signed GET URL with cache headers', async () => {
    const response = await fetch(`${baseUrl}/media/images/dramas/d1/images/poster/p1.webp`, {
      redirect: 'manual',
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://signed.example/dramas/d1/images/poster/p1.webp?X-Amz-Expires=3600',
    );
    expect(response.headers.get('cache-control')).toBe('public, max-age=3000');
    expect(signer.createSignedGetUrl).toHaveBeenCalledWith('dramas/d1/images/poster/p1.webp');
  });

  it.each([
    '/media/images/dramas/d1/episodes/e1/videos/v1.mp4',
    '/media/images/dramas/d1/preview/v1.mp4',
    '/media/images/dramas/d1/episodes/e1/subtitles/ko.vtt',
    '/media/images/dramas/d1/images/poster/secret.png',
  ])('returns 404 without signing for non-image key %s', async (path) => {
    const response = await fetch(`${baseUrl}${path}`, { redirect: 'manual' });

    expect(response.status).toBe(404);
    expect(signer.createSignedGetUrl).not.toHaveBeenCalled();
  });
});
