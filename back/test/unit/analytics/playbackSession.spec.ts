import { describe, expect, it, vi } from 'vitest';
import { FixedWindowLimiter } from '../../../src/analytics/fixedWindowLimiter.js';
import { PlaybackSessionService } from '../../../src/analytics/playbackSessionService.js';
import { playbackEventParameters, AnalyticsEventService } from '../../../src/analytics/analyticsEventService.js';
import { parseTrustProxy } from '../../../src/common/http/clientIp.js';

function sessionRepository() {
  const values = vi.fn();
  const execute = vi.fn(async () => ({}));
  const builder = { insert: () => builder, into: () => builder, values: (row: unknown) => { values(row); return builder; }, updateEntity: () => builder, execute };
  return { repository: { createQueryBuilder: () => builder }, values, execute };
}

const input = { videoId: 11, episodeId: 7, dramaId: 3, userId: null, durationMs: 420000 };

describe('FixedWindowLimiter', () => {
  it('allows `limit` hits per window, then reports seconds until reset, then resets', async () => {
    const limiter = new FixedWindowLimiter(300, 60_000);
    for (let index = 0; index < 300; index += 1) expect(await limiter.hit('ip', 1_000)).toBe(0);
    expect(await limiter.hit('ip', 31_000)).toBe(30);
    expect(await limiter.hit('ip', 60_999)).toBe(1);
    expect(await limiter.hit('other-ip', 31_000)).toBe(0);
    expect(await limiter.hit('ip', 61_000)).toBe(0);
  });
});

describe('PlaybackSessionService', () => {
  it('stores the server-chosen video, episode, drama, user, and duration with UTC application timestamps', async () => {
    const { repository, values } = sessionRepository();
    const service = new PlaybackSessionService(repository as never);
    const now = new Date('2026-11-25T02:59:00.000Z');

    const uuid = await service.issue({ ...input, userId: 5 }, '203.0.113.7', now);

    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(values).toHaveBeenCalledWith({
      uuid, videoId: 11, episodeId: 7, dramaId: 3, userId: 5, installId: null, durationMs: 420000,
      watchedMs: 0, maxReachedMs: 0, createdAt: now, updatedAt: now,
    });
  });

  it('returns null from the 61st issue per IP in a minute without creating a row', async () => {
    const { repository, execute } = sessionRepository();
    const service = new PlaybackSessionService(repository as never);
    const now = new Date('2026-11-25T02:59:00.000Z');

    for (let index = 0; index < 60; index += 1) {
      expect(await service.issue(input, '203.0.113.7', now)).not.toBeNull();
    }
    expect(await service.issue(input, '203.0.113.7', now)).toBeNull();
    expect(execute).toHaveBeenCalledTimes(60);
    expect(await service.issue(input, '198.51.100.1', now)).not.toBeNull();
    expect(await service.issue(input, '203.0.113.7', new Date(now.getTime() + 60_000))).not.toBeNull();
  });
});

describe('AnalyticsEventService', () => {
  const event = {
    eventId: '5a7c2e14-93d1-4b6f-a0e8-7f2c4d9b1e35', type: 'playback_end' as const,
    occurredAt: new Date('2026-11-25T03:00:05.000Z'), playbackSessionId: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
    watchedMs: 44500, maxReachedMs: 45000,
  };

  it('binds one parameter per placeholder of the single UPDATE', async () => {
    const query = vi.fn(async () => undefined);
    const service = new AnalyticsEventService({ query } as never);
    const receivedAt = new Date('2026-11-25T03:00:10.000Z');
    await service.record({
      installId: '3f6c1d2a-8b4e-4c7f-9a1d-2e5b7c9d0f13', sentAt: receivedAt,
      events: [{ ...event, occurredAt: event.occurredAt.toISOString() }],
    }, receivedAt);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, parameters] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql.split('?').length - 1).toBe(parameters.length);
    expect(sql).toMatch(/^\s*UPDATE playback_sessions/);
    // last_played_at must be assigned before watched_ms so it compares against the stored value.
    expect(sql.indexOf('last_played_at =')).toBeLessThan(sql.indexOf('watched_ms = GREATEST'));
    expect(sql).toContain('(install_id IS NULL OR install_id = ?)');
    expect(sql).toContain('(ended_at IS NULL OR GREATEST(created_at, ?) <= ended_at)');
    expect(parameters).toEqual(playbackEventParameters(event, '3f6c1d2a-8b4e-4c7f-9a1d-2e5b7c9d0f13', receivedAt));
  });

  it('marks playback start only for start events or progress with real values, and end only for playback_end', () => {
    const at = new Date('2026-11-25T03:00:10.000Z');
    const flags = (overrides: Partial<typeof event> & { type: typeof event.type | 'playback_start' | 'playback_progress' }) => {
      const parameters = playbackEventParameters({ ...event, ...overrides } as never, 'install', at);
      return { starts: parameters[1], ends: parameters[19] };
    };
    expect(flags({ type: 'playback_start', watchedMs: 0, maxReachedMs: 0 })).toEqual({ starts: 1, ends: 0 });
    expect(flags({ type: 'playback_progress', watchedMs: 0, maxReachedMs: 0 })).toEqual({ starts: 0, ends: 0 });
    expect(flags({ type: 'playback_progress', watchedMs: 0, maxReachedMs: 100 })).toEqual({ starts: 1, ends: 0 });
    expect(flags({ type: 'playback_end', watchedMs: 0, maxReachedMs: 0 })).toEqual({ starts: 0, ends: 1 });
  });

  it('does not store phase 2 feed impressions yet', async () => {
    const query = vi.fn(async () => undefined);
    const service = new AnalyticsEventService({ query } as never);
    const receivedAt = new Date('2026-11-25T03:00:10.000Z');
    await service.record({
      installId: '3f6c1d2a-8b4e-4c7f-9a1d-2e5b7c9d0f13', sentAt: receivedAt,
      events: [{ eventId: '0b9e4f6a-1c2d-4e3f-8a5b-6c7d8e9f0a1b', type: 'feed_impression', occurredAt: receivedAt.toISOString(),
        dramaUuid: '00000002-0000-4000-8000-000000000001', feedPosition: 3 }],
    }, receivedAt);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('TRUST_PROXY', () => {
  it('defaults to not trusting forwarded headers and accepts hop counts or proxy lists', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy(' false ')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
    expect(() => parseTrustProxy('true')).toThrow(/TRUST_PROXY/);
  });
});
