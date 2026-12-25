import { NotFoundException } from '@nestjs/common';
import { EpisodeAccessDeniedException, InvalidTokenException } from '../../../src/common/error/error.customExceptions.js';
import { PublicCatalogController } from '../../../src/content/publicCatalogController.js';
import { OptionalJwtAuthGuard } from '../../../src/identity/optionalJwtAuthGuard.js';
import { RequestRateLimitGuard } from '../../../src/common/http/requestRateLimit.js';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicCatalogService } from '../../../src/content/publicCatalogService.js';
import { UserWatchProgress } from '../../../src/playback/entities/userWatchProgress.entity.js';

const repository = () => ({
  find: vi.fn().mockResolvedValue([]),
  findBy: vi.fn().mockResolvedValue([]),
  findOne: vi.fn().mockResolvedValue(null),
  findOneBy: vi.fn().mockResolvedValue(null),
  createQueryBuilder: vi.fn(() => ({
    innerJoin: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    getRawMany: vi.fn().mockResolvedValue([]),
    getRawOne: vi.fn().mockResolvedValue(null),
  })),
});

describe('PublicCatalogService publication boundaries', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { status: 'DRAFT', publishedAt: new Date('2026-10-08T00:00:00Z') },
    { status: 'PUBLISHED', publishedAt: null },
    { status: 'PUBLISHED', publishedAt: new Date('2026-10-10T00:00:00Z') },
  ])('rejects a non-public detail: %j', async (drama) => {
    const dramas = repository();
    dramas.findOne.mockResolvedValue(drama);
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never,
      repository() as never, repository() as never, repository() as never,
      repository() as never,
    );

    await expect(service.getDrama('non-public', new Date('2026-10-09T00:00:00Z')))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('excludes hidden, undated, and future episodes from public counts', async () => {
    const now = new Date('2026-10-09T00:00:00Z');
    const past = new Date('2026-10-08T00:00:00Z');
    const future = new Date('2026-10-10T00:00:00Z');
    const query = {
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([{ id: 1, uuid: 'public', productionCompanyId: 1 }]),
      limit: vi.fn().mockReturnThis(),
    };
    const dramas = { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(query) };
    const episodes = repository();
    episodes.findBy.mockResolvedValue([
      { dramaId: 1, status: 'PUBLISHED', publishedAt: past, pricePoints: 0 },
      { dramaId: 1, status: 'PUBLISHED', publishedAt: now, pricePoints: 30 },
      { dramaId: 1, status: 'HIDDEN', publishedAt: past, pricePoints: 0 },
      { dramaId: 1, status: 'PUBLISHED', publishedAt: null, pricePoints: 0 },
      { dramaId: 1, status: 'PUBLISHED', publishedAt: future, pricePoints: 0 },
    ]);
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never,
      repository() as never, repository() as never, repository() as never,
      episodes as never,
    );

    await expect(service.listDramas({ page: 1 }, now)).resolves.toEqual({
      items: [expect.objectContaining({ episodeCount: 2, freeEpisodeCount: 1 })], page: 1, hasNext: false,
    });
  });

  it('queries public detail episodes in database order and joins only the requested user entitlement', async () => {
    const now = new Date('2026-10-09T00:00:00Z');
    const user = { id: 4, uuid: 'user-uuid' };
    const query = {
      leftJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([
        {
          id: 12,
          uuid: 'episode-uuid',
          episodeNumber: 2,
          title: 'Episode',
          synopsis: null,
          durationMs: 1000,
          pricePoints: 20,
          unlocked: '1',
          progressVideoId: 82,
          positionMs: 450,
          isCompleted: 1,
          lastPlayedAt: new Date('2026-10-08T00:00:00Z'),
          videoUuid: 'full-video-uuid',
          isSaved: '1',
        },
      ]),
    };
    const drama = {
      id: 7,
      uuid: 'drama-uuid',
      status: 'PUBLISHED',
      publishedAt: new Date('2026-10-08T00:00:00Z'),
      productionCompanyId: 1,
      publicSlug: 'drama',
      title: 'Drama',
      shortDescription: 'Description',
      synopsis: 'Synopsis',
    };
    const dramas = repository();
    dramas.findOne.mockResolvedValue(drama);
    const episodes = {
      ...repository(),
      createQueryBuilder: vi.fn().mockReturnValue(query),
    };
    const users = repository();
    users.findOneBy.mockResolvedValue(user);
    const images = repository();
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never,
      repository() as never, images as never, repository() as never,
      episodes as never, users as never,
    );

    const detail = await service.getDrama('drama-uuid', now, user.uuid);

    expect(users.findOneBy).toHaveBeenCalledWith({ uuid: user.uuid });
    expect(query.leftJoin).toHaveBeenCalledWith(
      expect.any(Function),
      'entitlement',
      'entitlement.episodeId = episode.id AND entitlement.userId = :userId',
      { userId: user.id },
    );
    expect(query.leftJoin).toHaveBeenCalledWith(
      UserWatchProgress,
      'progress',
      'progress.videoId = video.id AND progress.userId = :userId',
      { userId: user.id },
    );
    expect(query.leftJoin).toHaveBeenCalledWith(
      expect.any(Function), 'saved',
      "saved.videoId = video.id AND saved.userId = :userId AND saved.contentType = 'EPISODE'",
      { userId: user.id },
    );
    expect(query.where).toHaveBeenCalledWith('episode.dramaId = :dramaId', { dramaId: drama.id });
    expect(query.andWhere).toHaveBeenCalledWith('episode.status = :status', { status: 'PUBLISHED' });
    expect(query.andWhere).toHaveBeenCalledWith('episode.publishedAt <= :now', { now });
    expect(query.orderBy).toHaveBeenCalledWith('episode.episodeNumber', 'ASC');
    expect(episodes.findBy).not.toHaveBeenCalled();
    expect(detail.episodes).toEqual([
      expect.objectContaining({
        uuid: 'episode-uuid',
        videoUuid: 'full-video-uuid',
        isSaved: true,
        isUnlocked: true,
        watchProgress: {
          positionMs: 450,
          isCompleted: true,
          lastPlayedAt: '2026-10-08T00:00:00.000Z',
        },
      }),
    ]);
    expect(detail.episodes[0]).not.toHaveProperty('id');
  });

  it('keeps the lowest display order cover for each episode and null for a missing cover', async () => {
    const dramas = repository();
    dramas.findOne.mockResolvedValue({ id: 7, status: 'PUBLISHED', publishedAt: new Date(0) });
    const episodes = repository();
    const query = episodes.createQueryBuilder();
    query.getRawMany.mockResolvedValue([1, 2, 3].map(id => ({ id, progressVideoId: null })));
    episodes.createQueryBuilder.mockReturnValue(query);
    const images = repository();
    const covers = [
      { contentId: 1, displayOrder: 1, storageKey: 'first.webp' },
      { contentId: 2, displayOrder: 2, storageKey: 'second.webp' },
      { contentId: 1, displayOrder: 3, storageKey: 'alternate.webp' },
    ];
    images.findBy.mockResolvedValueOnce([]).mockResolvedValueOnce(covers);
    images.find.mockResolvedValue(covers);
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never, repository() as never,
      images as never, repository() as never, episodes as never, repository() as never,
      undefined, {} as never,
    );

    const detail = await service.getDrama('drama');
    expect(detail.episodes.map(episode => episode.image)).toEqual(['first.webp', 'second.webp', null]);
    expect(images.find).toHaveBeenCalledWith({
      where: { contentType: 'EPISODE', kind: 'EPISODE_COVER', contentId: expect.anything() },
      order: { displayOrder: 'ASC' },
    });
  });

  it('rejects a well-formed but unknown detail user', async () => {
    const dramas = repository();
    dramas.findOne.mockResolvedValue({
      id: 1,
      status: 'PUBLISHED',
      publishedAt: new Date('2026-10-08T00:00:00Z'),
    });
    const users = repository();
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never,
      repository() as never, repository() as never, repository() as never,
      repository() as never, users as never,
    );

    await expect(service.getDrama('drama', new Date('2026-10-09T00:00:00Z'), 'missing-user'))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns anonymous detail with no user progress and only free episodes unlocked', async () => {
    const query = {
      leftJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([
        { id: 1, uuid: 'free', episodeNumber: 1, title: null, synopsis: null, durationMs: 1000, pricePoints: 0,
          unlocked: '1', progressVideoId: null, positionMs: null, isCompleted: null, lastPlayedAt: null, videoUuid: 'free-video', isSaved: 0 },
        { id: 2, uuid: 'paid', episodeNumber: 2, title: null, synopsis: null, durationMs: 1000, pricePoints: 10,
          unlocked: '0', progressVideoId: null, positionMs: null, isCompleted: null, lastPlayedAt: null, videoUuid: null, isSaved: 0 },
      ]),
    };
    const drama = { id: 7, uuid: 'drama', status: 'PUBLISHED', publishedAt: new Date('2026-10-08T00:00:00Z'),
      productionCompanyId: 1, publicSlug: 'drama', title: 'Drama', shortDescription: '', synopsis: '' };
    const dramas = repository();
    dramas.findOne.mockResolvedValue(drama);
    const service = new PublicCatalogService(
      dramas as never, repository() as never, repository() as never, repository() as never,
      repository() as never, repository() as never,
      { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(query) } as never,
    );

    const detail = await service.getDrama('drama');

    expect(detail.episodes.map(({ isUnlocked, watchProgress }) => [isUnlocked, watchProgress]))
      .toEqual([[true, null], [false, null]]);
    expect(query.leftJoin).toHaveBeenCalledWith(expect.any(Function), 'entitlement',
      'entitlement.episodeId = episode.id AND entitlement.userId = :userId', { userId: null });
  });

  it.each([null, new Date('2999-01-01T00:00:00Z')])(
    'rejects preview playback before publication: %s',
    async (publishedAt) => {
      vi.stubEnv('NODE_ENV', 'development');
      const dramas = repository();
      dramas.findOne.mockResolvedValue({ status: 'PUBLISHED', publishedAt });
      const service = new PublicCatalogService(
        dramas as never, repository() as never, repository() as never,
        repository() as never, repository() as never, repository() as never,
        repository() as never,
      );

      await expect(service.getDramaPreviewPlaybackUrl('not-yet-public', 'preview'))
        .rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('signs allowed episode, subtitle, and preview playback in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const episodeQuery = {
      ...repository().createQueryBuilder(),
      getRawOne: vi.fn().mockResolvedValue({ storageKey: 'episode.mp4', videoUuid: 'full-video', isSaved: 0,
        title: 'Episode', episodeNumber: 1, durationMs: 1000, userId: null, pricePoints: 0, entitlementId: null,
        videoId: 11, episodeId: 7, dramaId: 3 }),
      getRawMany: vi.fn().mockResolvedValue([{ languageCode: 'ko', format: 'VTT', storageKey: 'ko.vtt' }]),
    };
    const previewQuery = {
      ...repository().createQueryBuilder(),
      getRawOne: vi.fn().mockResolvedValue({ videoUuid: 'preview-video', storageKey: 'preview.mp4', durationMs: 30000, isSaved: 0 }),
    };
    const signer = { createSignedGetUrl: vi.fn(async (key: string) => `https://signed/${key}`) };
    const sessions = { issue: vi.fn().mockResolvedValue('session-uuid') };
    const service = new PublicCatalogService(
      repository() as never, repository() as never, repository() as never, repository() as never,
      repository() as never, { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(previewQuery) } as never,
      { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(episodeQuery) } as never,
      repository() as never, signer as never, sessions as never,
    );

    await expect(service.getEpisodePlaybackUrl('episode', undefined, '203.0.113.7')).resolves.toMatchObject({
      url: 'https://signed/episode.mp4',
      subtitles: [{ languageCode: 'ko', format: 'VTT', url: 'https://signed/ko.vtt' }],
      playbackSessionId: 'session-uuid',
    });
    expect(sessions.issue).toHaveBeenCalledTimes(1);
    expect(sessions.issue).toHaveBeenCalledWith(
      { videoId: 11, episodeId: 7, dramaId: 3, userId: null, durationMs: 1000 }, '203.0.113.7', expect.any(Date));
    await expect(service.getDramaPreviewPlaybackUrl('drama', 'preview'))
      .resolves.toEqual({ url: 'https://signed/preview.mp4', videoUuid: 'preview-video', isSaved: false, durationMs: 30000 });
    // Preview (빼꼼 쇼츠) playback is not a view and never issues an analytics session.
    expect(sessions.issue).toHaveBeenCalledTimes(1);
    expect(signer.createSignedGetUrl.mock.calls.map(([key]) => key)).toEqual(['episode.mp4', 'ko.vtt', 'preview.mp4']);
  });

  it.each(['development', 'production'])('distinguishes anonymous paid playback from an authenticated missing entitlement in %s', async (nodeEnv) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    const query = {
      innerJoin: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      getRawOne: vi.fn().mockResolvedValue({ storageKey: 'episode.mp4', videoUuid: 'full-video', isSaved: 0,
        title: 'Episode', episodeNumber: 1, durationMs: 1000, userId: null, pricePoints: 10, entitlementId: null }),
    };
    const episodes = { ...repository(), createQueryBuilder: vi.fn().mockReturnValue(query) };
    const signer = { createSignedGetUrl: vi.fn() };
    const service = new PublicCatalogService(
      repository() as never, repository() as never, repository() as never, repository() as never,
      repository() as never, repository() as never, episodes as never, repository() as never, signer as never,
    );

    await expect(service.getEpisodePlaybackUrl('episode')).rejects.toBeInstanceOf(InvalidTokenException);
    query.getRawOne.mockResolvedValueOnce({ storageKey: 'episode.mp4', videoUuid: 'full-video', isSaved: 0,
      title: 'Episode', episodeNumber: 1, durationMs: 1000, userId: 5, pricePoints: 10, entitlementId: null });
    await expect(service.getEpisodePlaybackUrl('episode', 'user-uuid'))
      .rejects.toBeInstanceOf(EpisodeAccessDeniedException);
    expect(signer.createSignedGetUrl).not.toHaveBeenCalled();
  });
});

describe('PublicCatalogController optional identity', () => {
  it('uses only request.user for every personalized catalog route', async () => {
    const service = {
      getDrama: vi.fn(),
      getEpisodePlaybackUrl: vi.fn(),
      listDramas: vi.fn(),
      getDramaPreviewPlaybackUrl: vi.fn(),
    };
    const controller = new PublicCatalogController(service as never);
    const request = { user: { uuid: 'jwt-user' } } as never;

    controller.getDrama('drama', request);
    controller.getEpisodePlayback('episode', request);
    controller.listDramas({}, request);
    controller.getDramaPreviewPlayback('drama', 'preview', request);

    expect(service.getDrama).toHaveBeenCalledWith('drama', undefined, 'jwt-user');
    expect(service.getEpisodePlaybackUrl).toHaveBeenCalledWith('episode', 'jwt-user', 'unknown');
    expect(service.listDramas).toHaveBeenCalledWith({ page: 1 }, undefined, 'jwt-user');
    expect(service.getDramaPreviewPlaybackUrl).toHaveBeenCalledWith('drama', 'preview', 'jwt-user');
    expect(Reflect.getMetadata(GUARDS_METADATA, PublicCatalogController.prototype.getDrama))
      .toEqual([OptionalJwtAuthGuard]);
    expect(Reflect.getMetadata(GUARDS_METADATA, PublicCatalogController.prototype.getEpisodePlayback))
      .toEqual([OptionalJwtAuthGuard]);
    // The search rate limit runs after the optional JWT guard.
    expect(Reflect.getMetadata(GUARDS_METADATA, PublicCatalogController.prototype.listDramas))
      .toEqual([OptionalJwtAuthGuard, RequestRateLimitGuard]);
    expect(Reflect.getMetadata(GUARDS_METADATA, PublicCatalogController.prototype.getDramaPreviewPlayback))
      .toEqual([OptionalJwtAuthGuard]);
  });
});
