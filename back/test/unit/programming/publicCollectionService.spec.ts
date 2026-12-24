import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicCollectionService } from '../../../src/programming/publicCollectionService.js';

const repository = () => ({
  find: vi.fn().mockResolvedValue([]),
  findOne: vi.fn().mockResolvedValue(null),
  createQueryBuilder: vi.fn(() => ({
    leftJoin: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    getRawMany: vi.fn().mockResolvedValue([]),
  })),
});

describe('PublicCollectionService scheduling boundaries', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('uses the lowest display order per image kind and keeps all campaigns in order', async () => {
    vi.stubEnv('AWS_REGION', 'ap-northeast-2');
    vi.stubEnv('S3_BUCKET', 'test-bucket');
    const collections = repository();
    collections.findOne.mockResolvedValue({ id: 1, code: 'HOME_FEATURED' });
    const items = repository();
    items.find.mockResolvedValue([{ dramaId: 7, displayOrder: 1, startsAt: null, endsAt: null }]);
    const dramas = repository();
    dramas.find.mockResolvedValue([{ id: 7, status: 'PUBLISHED', publishedAt: new Date(0) }]);
    const images = repository();
    const rows = [
      { contentId: 7, kind: 'POSTER', displayOrder: 3, storageKey: 'poster-3.webp' },
      { contentId: 7, kind: 'CAMPAIGN', displayOrder: 2, storageKey: 'banner-2.webp' },
      { contentId: 7, kind: 'POSTER', displayOrder: 1, storageKey: 'poster-1.webp' },
      { contentId: 7, kind: 'CAMPAIGN', displayOrder: 1, storageKey: 'banner-1.webp' },
    ];
    images.find.mockImplementation(async ({ order }) => order?.displayOrder === 'ASC'
      ? [...rows].sort((a, b) => a.displayOrder - b.displayOrder)
      : rows);
    const service = new PublicCollectionService(
      collections as never, items as never, dramas as never,
      repository() as never, repository() as never, repository() as never,
      images as never, repository() as never, repository() as never,
    );

    const { dramas: [drama] } = await service.getCollection('HOME_FEATURED');
    expect(drama.imageUrls.poster).toMatch(/\/poster-1\.webp$/);
    expect(drama.imageUrls.campaigns).toEqual([
      expect.stringMatching(/\/banner-1\.webp$/), expect.stringMatching(/\/banner-2\.webp$/),
    ]);
  });

  it('excludes non-public dramas and items outside their display window', async () => {
    const now = new Date('2026-10-09T00:00:00Z');
    const past = new Date('2026-10-08T00:00:00Z');
    const future = new Date('2026-10-10T00:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const collections = repository();
    collections.findOne.mockResolvedValue({ id: 1, code: 'HOME_FEATURED', title: 'Home', description: null });
    const items = repository();
    items.find.mockResolvedValue([
      { dramaId: 1, displayOrder: 1, startsAt: null, endsAt: null },
      { dramaId: 2, displayOrder: 2, startsAt: null, endsAt: null },
      { dramaId: 3, displayOrder: 3, startsAt: null, endsAt: null },
      { dramaId: 4, displayOrder: 4, startsAt: null, endsAt: null },
      { dramaId: 5, displayOrder: 5, startsAt: future, endsAt: null },
      { dramaId: 6, displayOrder: 6, startsAt: null, endsAt: past },
      { dramaId: 7, displayOrder: 7, startsAt: null, endsAt: now },
      { dramaId: 8, displayOrder: 8, startsAt: now, endsAt: future },
    ]);
    const dramas = repository();
    dramas.find.mockResolvedValue(
      Array.from({ length: 8 }, (_, index) => ({
        id: index + 1, uuid: 'drama-' + (index + 1), productionCompanyId: 1,
        status: index === 1 ? 'DRAFT' : 'PUBLISHED',
        publishedAt: index === 2 ? future : index === 3 ? null : past,
      })),
    );
    const episodes = repository();
    episodes.find.mockResolvedValue([
      { dramaId: 1, status: 'PUBLISHED', publishedAt: now, pricePoints: 0 },
      { dramaId: 1, status: 'HIDDEN', publishedAt: past, pricePoints: 0 },
      { dramaId: 1, status: 'PUBLISHED', publishedAt: future, pricePoints: 0 },
      { dramaId: 1, status: 'PUBLISHED', publishedAt: null, pricePoints: 0 },
    ]);
    const previewQuery = {
      leftJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([
        { uuid: 'preview-uuid', contentId: 1, storageKey: 'preview.mp4', durationMs: 30000, displayOrder: 1, isSaved: '1' },
      ]),
    };
    const previews = { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(previewQuery) };
    const service = new PublicCollectionService(
      collections as never, items as never, dramas as never,
      repository() as never, repository() as never, repository() as never,
      repository() as never, previews as never, episodes as never,
    );

    const response = await service.getCollection('HOME_FEATURED');

    expect(response.dramas.map(drama => drama.uuid)).toEqual(['drama-1', 'drama-8']);
    expect(response.dramas[0]).toMatchObject({
      publishedEpisodeCount: 1,
      freeEpisodeCount: 1,
      previewVideos: [{ uuid: 'preview-uuid', isSaved: true }],
    });
    expect(previewQuery.leftJoin).toHaveBeenCalledWith(
      expect.any(Function), 'saved',
      "saved.videoId = video.id AND saved.userId = viewer.id AND saved.contentType = 'PREVIEW'",
    );
  });
});
