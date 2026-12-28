import { describe, expect, it } from 'vitest';
import { createDramaImageUrls, isPublicImageStorageKey } from '../../../src/content/mediaUrl.js';

describe('createDramaImageUrls', () => {
  it('creates public S3 URLs while preserving the image storage keys', () => {
    expect(
      createDramaImageUrls(
        {
          poster: 'dramas/drama-1/images/poster/image-1.webp',
          posterLandscape: 'dramas/drama-1/images/poster-landscape/image-4.webp',
          homeHero: 'dramas/drama-1/images/home-hero/image-2.webp',
          detailCover: null,
          campaigns: ['dramas/drama-1/images/campaign/image-3.webp'],
        },
        { AWS_REGION: 'ap-northeast-2', S3_BUCKET: 'aivideo-dev' },
      ),
    ).toEqual({
      poster: 'https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/dramas/drama-1/images/poster/image-1.webp',
      posterLandscape: 'https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/dramas/drama-1/images/poster-landscape/image-4.webp',
      homeHero: 'https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/dramas/drama-1/images/home-hero/image-2.webp',
      detailCover: null,
      campaigns: ['https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/dramas/drama-1/images/campaign/image-3.webp'],
    });
  });

  it('returns null URLs when bucket configuration is missing', () => {
    expect(
      createDramaImageUrls(
        { poster: 'poster.webp', posterLandscape: null, homeHero: null, detailCover: null, campaigns: [] },
        {},
      ),
    ).toEqual({ poster: null, posterLandscape: null, homeHero: null, detailCover: null, campaigns: [] });
  });

  it('encodes each storage key segment', () => {
    expect(
      createDramaImageUrls(
        { poster: 'dramas/drama 1/images/poster/image 1.webp', posterLandscape: null, homeHero: null, detailCover: null, campaigns: [] },
        { AWS_REGION: 'ap-northeast-2', S3_BUCKET: 'aivideo-dev' },
      ).poster,
    ).toBe('https://aivideo-dev.s3.ap-northeast-2.amazonaws.com/dramas/drama%201/images/poster/image%201.webp');
  });

  it('uses S3_PUBLIC_BASE_URL when configured for private S3-compatible buckets', () => {
    expect(
      createDramaImageUrls(
        {
          poster: 'dramas/drama-1/images/poster/image-1.webp',
          posterLandscape: null,
          homeHero: null,
          detailCover: null,
          campaigns: [],
        },
        { S3_PUBLIC_BASE_URL: 'https://api.example.com/media/images/' },
      ).poster,
    ).toBe('https://api.example.com/media/images/dramas/drama-1/images/poster/image-1.webp');
  });
});

describe('isPublicImageStorageKey', () => {
  it('allows only documented public WebP image key patterns', () => {
    expect(isPublicImageStorageKey('dramas/d1/images/poster/i1.webp')).toBe(true);
    expect(isPublicImageStorageKey('dramas/d1/images/poster-landscape/i1.webp')).toBe(true);
    expect(isPublicImageStorageKey('dramas/d1/episodes/e1/images/i1.webp')).toBe(true);
    expect(isPublicImageStorageKey('genres/1/images/i1.webp')).toBe(true);
  });

  it('rejects private videos, subtitles, traversal, and non-webp files', () => {
    expect(isPublicImageStorageKey('dramas/d1/episodes/e1/videos/v1.mp4')).toBe(false);
    expect(isPublicImageStorageKey('dramas/d1/preview/v1.mp4')).toBe(false);
    expect(isPublicImageStorageKey('dramas/d1/episodes/e1/subtitles/ko.vtt')).toBe(false);
    expect(isPublicImageStorageKey('dramas/../images/poster/i1.webp')).toBe(false);
    expect(isPublicImageStorageKey('dramas/d1/images/poster/i1.png')).toBe(false);
  });
});

