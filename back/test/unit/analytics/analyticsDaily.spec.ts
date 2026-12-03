import { describe, expect, it, vi } from 'vitest';
import {
  aggregateEpisodeDay,
  buildViews,
  kstDayRange,
  recentKstDates,
  type StartedSession,
} from '../../../src/analytics/dailyAggregation.js';
import {
  AnalyticsDailyLockedError,
  runAnalyticsDaily,
  TypeOrmAnalyticsDailyStore,
  type AnalyticsDailyStore,
} from '../../../src/analytics/analyticsDailyJob.js';
import { parseDailyArguments } from '../../../src/analytics/analyticsDaily.js';

const DAY = kstDayRange('2026-12-02');
const at = (secondsAfterDayStart: number) => new Date(DAY.from.getTime() + secondsAfterDayStart * 1000);
let nextId = 1;
function session(overrides: Partial<StartedSession> & { start: number; lastPlayed?: number; lastEvent?: number }): StartedSession {
  const { start, lastPlayed, lastEvent, ...rest } = overrides;
  return {
    id: String(nextId++),
    installId: 'install-a',
    episodeId: 7,
    durationMs: 100_000,
    startedAt: at(start),
    lastPlayedAt: at(lastPlayed ?? start + 10),
    lastEventAt: at(lastEvent ?? lastPlayed ?? start + 10),
    watchedMs: 10_000,
    maxReachedMs: 10_000,
    ...rest,
  };
}

describe('KST dates', () => {
  it('maps a KST date to UTC [D-1 15:00, D 15:00)', () => {
    expect(DAY.from.toISOString()).toBe('2026-12-01T15:00:00.000Z');
    expect(DAY.to.toISOString()).toBe('2026-12-02T15:00:00.000Z');
    expect(() => kstDayRange('2026-02-30')).toThrow();
  });

  it('recomputes D-1..D-3 for a 00:10 KST run', () => {
    expect(recentKstDates(new Date('2026-12-03T15:10:00.000Z'))).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
  });
});

describe('view rules', () => {
  it('merges a reopen within 30s of the previous last event into one view, with the first session length', () => {
    const views = buildViews([
      session({ start: 0, lastEvent: 60, watchedMs: 40_000, maxReachedMs: 40_000 }),
      session({ start: 90, watchedMs: 50_000, maxReachedMs: 95_000, durationMs: 200_000 }),
    ]);
    expect(views).toEqual([{ episodeId: 7, startedAt: at(0), durationMs: 100_000, watchMs: 90_000, bucket: 19 }]);
  });

  it('counts a reopen after more than 30s as a new view', () => {
    expect(buildViews([session({ start: 0, lastEvent: 60 }), session({ start: 91 })])).toHaveLength(2);
  });

  it('does not merge different episodes or installs', () => {
    expect(buildViews([
      session({ start: 0, lastEvent: 60 }),
      session({ start: 70, episodeId: 8 }),
      session({ start: 75, installId: 'install-b' }),
    ])).toHaveLength(3);
  });

  it('excludes the later of two overlapping sessions on one install, with 5s slack', () => {
    const views = buildViews([
      session({ start: 0, lastPlayed: 100 }),
      session({ start: 50, episodeId: 8 }),
      session({ start: 96, episodeId: 9 }),
    ]);
    expect(views.map((view) => view.episodeId)).toEqual([7, 9]);
  });

  it('caps watch time and reach at the video length', () => {
    const [view] = buildViews([session({ start: 0, watchedMs: 500_000, maxReachedMs: 500_000 })]);
    expect(view).toMatchObject({ watchMs: 100_000, bucket: 20 });
  });
});

describe('daily episode rows', () => {
  it('counts views, engaged views (>= 3s), completions (>= 90%), watch time, and reach buckets', () => {
    const views = buildViews([
      session({ start: 0, watchedMs: 2_999, maxReachedMs: 2_999, installId: 'a' }),
      session({ start: 0, watchedMs: 3_000, maxReachedMs: 89_999, installId: 'b' }),
      session({ start: 0, watchedMs: 90_000, maxReachedMs: 90_000, installId: 'c' }),
      session({ start: -10, installId: 'd' }),
      session({ start: 86_400, installId: 'e' }),
    ]);
    const { stats, reach } = aggregateEpisodeDay(views, DAY.from, DAY.to);
    expect(stats).toEqual([{ episodeId: 7, views: 3, engagedViews: 2, completions: 1, watchMs: 95_999, durationMsSum: 300_000 }]);
    expect(reach).toHaveLength(21);
    const reached = (bucket: number) => reach.find((row) => row.bucket === bucket)!.reachedViews;
    expect([reached(0), reached(1), reached(17), reached(18), reached(20)]).toEqual([3, 2, 2, 1, 0]);
  });

  it('dates a merged view by its first session even when the reopen is after midnight', () => {
    const views = buildViews([session({ start: 86_380, lastEvent: 86_395 }), session({ start: 86_410 })]);
    expect(aggregateEpisodeDay(views, DAY.from, DAY.to).stats[0].views).toBe(1);
    const next = kstDayRange('2026-12-03');
    expect(aggregateEpisodeDay(views, next.from, next.to).stats).toEqual([]);
  });
});

function memoryStore(sessions: StartedSession[], expiredSessions = 0) {
  const tables = new Map<string, { stats: unknown[]; reach: unknown[] }>();
  let expired = expiredSessions;
  const deleteCalls: { cutoff: Date; limit: number }[] = [];
  const store: AnalyticsDailyStore = {
    withLock: async (work) => work(),
    loadStartedSessions: async (from, to) => sessions.filter((row) => row.startedAt >= from && row.startedAt < to),
    replaceEpisodeDay: async (date, stats, reach) => { tables.set(date, { stats, reach }); },
    deleteSessionsCreatedBefore: async (cutoff, limit) => {
      deleteCalls.push({ cutoff, limit });
      const count = Math.min(limit, expired);
      expired -= count;
      return count;
    },
  };
  return { store, tables, deleteCalls, remaining: () => expired };
}

describe('runAnalyticsDaily', () => {
  const sessions = [
    session({ start: 0, lastEvent: 60 }),
    session({ start: 80 }),
    session({ start: 500, installId: 'install-b', maxReachedMs: 95_000 }),
  ];

  it('is idempotent: running the same date twice leaves identical rows', async () => {
    const { store, tables } = memoryStore(sessions);
    await runAnalyticsDaily(store, { dates: ['2026-12-02'] });
    const first = JSON.stringify(tables.get('2026-12-02'));
    await runAnalyticsDaily(store, { dates: ['2026-12-02'] });
    expect(JSON.stringify(tables.get('2026-12-02'))).toBe(first);
    expect(tables.get('2026-12-02')!.stats).toEqual([
      { episodeId: 7, views: 2, engagedViews: 2, completions: 1, watchMs: 30_000, durationMsSum: 200_000 },
    ]);
  });

  it('recomputes D-1..D-3 and deletes raw sessions older than 90 days in batches', async () => {
    const { store, tables, deleteCalls, remaining } = memoryStore(sessions, 2_500);
    const now = new Date('2026-12-03T15:10:00.000Z');
    const result = await runAnalyticsDaily(store, { now });
    expect([...tables.keys()]).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
    expect(result.deletedSessions).toBe(2_500);
    expect(remaining()).toBe(0);
    expect(deleteCalls.map((call) => call.limit)).toEqual([1000, 1000, 1000]);
    expect(deleteCalls[0].cutoff.toISOString()).toBe('2026-09-04T15:10:00.000Z');
  });

  it('skips deletion for an explicit backfill date', async () => {
    const { store, deleteCalls } = memoryStore(sessions, 10);
    expect((await runAnalyticsDaily(store, { dates: ['2026-12-02'] })).deletedSessions).toBeNull();
    expect(deleteCalls).toEqual([]);
  });

  it('rejects an invalid date before touching the store', async () => {
    const { store } = memoryStore(sessions);
    const withLock = vi.spyOn(store, 'withLock');
    await expect(runAnalyticsDaily(store, { dates: ['2026-13-01'] })).rejects.toThrow(/Invalid KST date/);
    expect(withLock).not.toHaveBeenCalled();
  });

  it('parses the CLI date arguments', () => {
    expect(parseDailyArguments([])).toBeUndefined();
    expect(parseDailyArguments(['--date', '2026-12-01', '--date', '2026-12-02'])).toEqual(['2026-12-01', '2026-12-02']);
    expect(() => parseDailyArguments(['2026-12-01'])).toThrow(/Usage/);
  });
});

describe('TypeOrmAnalyticsDailyStore lock', () => {
  function dataSource(acquired: number) {
    const query = vi.fn(async (sql: string) => sql.includes('GET_LOCK') ? [{ acquired }] : [{ released: 1 }]);
    const runner = { connect: vi.fn(async () => undefined), release: vi.fn(async () => undefined), query };
    return { source: { createQueryRunner: () => runner }, runner };
  }

  it('runs nothing and throws when another run holds the MySQL named lock', async () => {
    const { source, runner } = dataSource(0);
    const work = vi.fn(async () => 'done');
    await expect(new TypeOrmAnalyticsDailyStore(source as never).withLock(work)).rejects.toBeInstanceOf(AnalyticsDailyLockedError);
    expect(work).not.toHaveBeenCalled();
    expect(runner.query).toHaveBeenCalledWith('SELECT GET_LOCK(?, 0) AS acquired', ['aivideo.analytics_daily']);
    expect(runner.query.mock.calls.some(([sql]) => sql.includes('RELEASE_LOCK'))).toBe(false);
    expect(runner.release).toHaveBeenCalled();
  });

  it('runs the work on the locked connection and releases the lock even when the work fails', async () => {
    const { source, runner } = dataSource(1);
    await expect(new TypeOrmAnalyticsDailyStore(source as never).withLock(async () => { throw new Error('boom'); }))
      .rejects.toThrow('boom');
    expect(runner.query).toHaveBeenLastCalledWith('SELECT RELEASE_LOCK(?) AS released', ['aivideo.analytics_daily']);
    expect(runner.release).toHaveBeenCalled();
  });

  it('makes a second concurrent run fail while the first holds the lock', async () => {
    let held = false;
    const lockedSource = {
      createQueryRunner: () => ({
        connect: async () => undefined,
        release: async () => undefined,
        query: async (sql: string) => {
          if (sql.includes('GET_LOCK')) {
            if (held) return [{ acquired: 0 }];
            held = true;
            return [{ acquired: 1 }];
          }
          held = false;
          return [{ released: 1 }];
        },
      }),
    };
    const store = new TypeOrmAnalyticsDailyStore(lockedSource as never);
    let finishFirst!: () => void;
    const first = store.withLock(() => new Promise<string>((resolve) => { finishFirst = () => resolve('first'); }));
    await new Promise((resolve) => setImmediate(resolve));
    await expect(store.withLock(async () => 'second')).rejects.toBeInstanceOf(AnalyticsDailyLockedError);
    finishFirst();
    await expect(first).resolves.toBe('first');
    await expect(store.withLock(async () => 'third')).resolves.toBe('third');
  });
});
