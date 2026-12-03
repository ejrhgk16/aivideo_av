import { DataSource, IsNull, Not } from 'typeorm';
import { EpisodeDailyReach, EpisodeDailyStat, PlaybackSession } from './entities/index.js';
import {
  aggregateEpisodeDay,
  buildViews,
  kstDayRange,
  NEIGHBOR_WINDOW_MS,
  recentKstDates,
  type EpisodeDailyReachRow,
  type EpisodeDailyStatRow,
  type StartedSession,
} from './dailyAggregation.js';

export const RAW_RETENTION_DAYS = 90;
export const DELETE_BATCH_SIZE = 1000;
export const ANALYTICS_DAILY_LOCK = 'aivideo.analytics_daily';

/** Another run holds the DB lock; this run did nothing. */
export class AnalyticsDailyLockedError extends Error {
  constructor() {
    super('Another analytics daily run holds the lock.');
    this.name = 'AnalyticsDailyLockedError';
  }
}

export interface AnalyticsDailyStore {
  /** Runs `work` only while holding the cross-process lock; throws AnalyticsDailyLockedError when it is taken. */
  withLock<T>(work: () => Promise<T>): Promise<T>;
  loadStartedSessions(from: Date, to: Date): Promise<StartedSession[]>;
  /** Replaces every row of `date` in both tables in one transaction. */
  replaceEpisodeDay(date: string, stats: EpisodeDailyStatRow[], reach: EpisodeDailyReachRow[], now: Date): Promise<void>;
  /** Deletes up to `limit` sessions created before `cutoff`; returns the deleted count. */
  deleteSessionsCreatedBefore(cutoff: Date, limit: number): Promise<number>;
}

export type AnalyticsDailyResult = {
  dates: { date: string; episodes: number; views: number }[];
  deletedSessions: number | null;
};

/**
 * Daily analytics job: recompute KST dates (default D-1..D-3), then delete raw rows older than 90 days.
 * Explicit `dates` are a backfill and skip the deletion. Re-running a date replaces its rows with the same values.
 */
export async function runAnalyticsDaily(
  store: AnalyticsDailyStore,
  { now = new Date(), dates }: { now?: Date; dates?: string[] } = {},
): Promise<AnalyticsDailyResult> {
  const targets = dates ?? recentKstDates(now);
  for (const date of targets) kstDayRange(date);
  return store.withLock(async () => {
    const result: AnalyticsDailyResult = { dates: [], deletedSessions: null };
    for (const date of targets) {
      const { from, to } = kstDayRange(date);
      const sessions = await store.loadStartedSessions(
        new Date(from.getTime() - NEIGHBOR_WINDOW_MS),
        new Date(to.getTime() + NEIGHBOR_WINDOW_MS),
      );
      const { stats, reach } = aggregateEpisodeDay(buildViews(sessions), from, to);
      await store.replaceEpisodeDay(date, stats, reach, now);
      result.dates.push({ date, episodes: stats.length, views: stats.reduce((sum, row) => sum + row.views, 0) });
    }
    if (dates === undefined) {
      // TODO(account withdrawal): when withdrawal exists, also delete that user's raw rows and the user_id-NULL rows
      // of the install IDs they used (see _docs/api/06-analytics/events.md#보관과-개인정보).
      // TODO(analytics phase 2): apply the same retention to feed_impressions.occurred_at.
      const cutoff = new Date(now.getTime() - RAW_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      let deleted = 0;
      for (;;) {
        const count = await store.deleteSessionsCreatedBefore(cutoff, DELETE_BATCH_SIZE);
        deleted += count;
        if (count < DELETE_BATCH_SIZE) break;
      }
      result.deletedSessions = deleted;
    }
    return result;
  });
}

export class TypeOrmAnalyticsDailyStore implements AnalyticsDailyStore {
  constructor(private readonly dataSource: DataSource) {}

  async withLock<T>(work: () => Promise<T>): Promise<T> {
    // GET_LOCK belongs to one connection, so it is held on a dedicated query runner for the whole run.
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      // Raw SQL: MySQL named locks (GET_LOCK/RELEASE_LOCK) have no QueryBuilder equivalent. Timeout 0 = fail fast.
      const rows: { acquired: number | string | null }[] = await runner.query('SELECT GET_LOCK(?, 0) AS acquired', [ANALYTICS_DAILY_LOCK]);
      if (Number(rows[0]?.acquired) !== 1) throw new AnalyticsDailyLockedError();
      try {
        return await work();
      } finally {
        await runner.query('SELECT RELEASE_LOCK(?) AS released', [ANALYTICS_DAILY_LOCK]);
      }
    } finally {
      await runner.release();
    }
  }

  async loadStartedSessions(from: Date, to: Date): Promise<StartedSession[]> {
    const rows = await this.dataSource.getRepository(PlaybackSession).createQueryBuilder('session')
      .select('session.id', 'id')
      .addSelect('session.installId', 'installId')
      .addSelect('session.episodeId', 'episodeId')
      .addSelect('session.durationMs', 'durationMs')
      .addSelect('session.startedAt', 'startedAt')
      .addSelect('session.lastPlayedAt', 'lastPlayedAt')
      .addSelect('session.lastEventAt', 'lastEventAt')
      .addSelect('session.watchedMs', 'watchedMs')
      .addSelect('session.maxReachedMs', 'maxReachedMs')
      .where('session.startedAt >= :from AND session.startedAt < :to', { from, to })
      .andWhere({ installId: Not(IsNull()) })
      .orderBy('session.startedAt', 'ASC')
      .addOrderBy('session.id', 'ASC')
      .getRawMany<{
        id: string | number; installId: string; episodeId: number | string; durationMs: number | string;
        startedAt: Date; lastPlayedAt: Date | null; lastEventAt: Date | null;
        watchedMs: number | string; maxReachedMs: number | string;
      }>();
    return rows.map((row) => ({
      id: String(row.id),
      installId: row.installId,
      episodeId: Number(row.episodeId),
      durationMs: Number(row.durationMs),
      startedAt: row.startedAt,
      lastPlayedAt: row.lastPlayedAt,
      lastEventAt: row.lastEventAt,
      watchedMs: Number(row.watchedMs),
      maxReachedMs: Number(row.maxReachedMs),
    }));
  }

  async replaceEpisodeDay(date: string, stats: EpisodeDailyStatRow[], reach: EpisodeDailyReachRow[], now: Date): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.createQueryBuilder().delete().from(EpisodeDailyReach).where('stat_date_kst = :date', { date }).execute();
      await manager.createQueryBuilder().delete().from(EpisodeDailyStat).where('stat_date_kst = :date', { date }).execute();
      for (let index = 0; index < stats.length; index += 500) {
        await manager.createQueryBuilder().insert().into(EpisodeDailyStat).values(stats.slice(index, index + 500).map((row) => ({
          episodeId: row.episodeId,
          statDateKst: date,
          views: row.views,
          engagedViews: row.engagedViews,
          completions: row.completions,
          watchMs: String(row.watchMs),
          durationMsSum: String(row.durationMsSum),
          createdAt: now,
          updatedAt: now,
        }))).updateEntity(false).execute();
      }
      for (let index = 0; index < reach.length; index += 500) {
        await manager.createQueryBuilder().insert().into(EpisodeDailyReach).values(reach.slice(index, index + 500).map((row) => ({
          episodeId: row.episodeId,
          statDateKst: date,
          bucket: row.bucket,
          reachedViews: row.reachedViews,
          createdAt: now,
          updatedAt: now,
        }))).updateEntity(false).execute();
      }
    });
  }

  async deleteSessionsCreatedBefore(cutoff: Date, limit: number): Promise<number> {
    const repository = this.dataSource.getRepository(PlaybackSession);
    const rows = await repository.createQueryBuilder('session')
      .select('session.id', 'id')
      .where('session.createdAt < :cutoff', { cutoff })
      .orderBy('session.id', 'ASC')
      .limit(limit)
      .getRawMany<{ id: string | number }>();
    if (rows.length === 0) return 0;
    await repository.createQueryBuilder().delete().from(PlaybackSession)
      .whereInIds(rows.map((row) => String(row.id)))
      .execute();
    return rows.length;
  }
}
