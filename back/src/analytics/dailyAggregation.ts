/** Pure view rules for the KST daily playback aggregation. */

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** Reopening the same episode within this time after the previous session's last event continues that view. */
export const REOPEN_MERGE_MS = 30_000;
/** Event-time slack between two sessions of one install before their play ranges count as overlapping. */
export const CONCURRENCY_TOLERANCE_MS = 5_000;
/** A view with at least this much watch time is an engaged view. */
export const ENGAGED_WATCH_MS = 3_000;
/** Reach bucket 18 of 20 = 90% of the video is a completion. */
export const COMPLETION_BUCKET = 18;
export const REACH_BUCKETS = 20;
/** Sessions loaded on each side of the target day so views and overlaps that cross midnight resolve the same way. */
export const NEIGHBOR_WINDOW_MS = DAY_MS;

export type StartedSession = {
  id: string;
  installId: string;
  episodeId: number;
  durationMs: number;
  startedAt: Date;
  lastPlayedAt: Date | null;
  lastEventAt: Date | null;
  watchedMs: number;
  maxReachedMs: number;
};

export type View = {
  episodeId: number;
  /** Date and length come from the first session of the view. */
  startedAt: Date;
  durationMs: number;
  watchMs: number;
  bucket: number;
};

export type EpisodeDailyStatRow = {
  episodeId: number;
  views: number;
  engagedViews: number;
  completions: number;
  watchMs: number;
  durationMsSum: number;
};

export type EpisodeDailyReachRow = { episodeId: number; bucket: number; reachedViews: number };

/** `YYYY-MM-DD` KST date → UTC `[from, to)`. */
export function kstDayRange(date: string): { from: Date; to: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid KST date: ${date}`);
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid KST date: ${date}`);
  }
  const from = new Date(midnight - KST_OFFSET_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

export function kstDate(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** KST dates D-1, D-2, D-3 for a run at `now` (D = today in KST). Older dates stay fixed. */
export function recentKstDates(now: Date, days = 3): string[] {
  return Array.from({ length: days }, (_, index) => kstDate(new Date(now.getTime() - (index + 1) * DAY_MS)));
}

function byStart(left: StartedSession, right: StartedSession): number {
  return left.startedAt.getTime() - right.startedAt.getTime() || (BigInt(left.id) < BigInt(right.id) ? -1 : 1);
}

/**
 * Turns started sessions into views:
 * 1. Concurrent playback: within one install, a session that starts before an earlier-started session's
 *    `[startedAt, lastPlayedAt]` range ends (minus 5s slack) is not a view.
 * 2. Reopen merge: a session of the same install and episode starting within 30s of the previous session's last
 *    event joins that view. The view keeps the first session's date and duration.
 */
export function buildViews(sessions: StartedSession[]): View[] {
  const byInstall = new Map<string, StartedSession[]>();
  for (const session of sessions) {
    const list = byInstall.get(session.installId) ?? [];
    list.push(session);
    byInstall.set(session.installId, list);
  }

  type OpenView = { first: StartedSession; watchedMs: number; maxReachedMs: number; lastEventAt: number };
  const views: OpenView[] = [];
  for (const list of byInstall.values()) {
    list.sort(byStart);
    let playedUntil = Number.NEGATIVE_INFINITY;
    const lastViewByEpisode = new Map<number, OpenView>();
    for (const session of list) {
      const start = session.startedAt.getTime();
      const concurrent = start < playedUntil - CONCURRENCY_TOLERANCE_MS;
      playedUntil = Math.max(playedUntil, (session.lastPlayedAt ?? session.startedAt).getTime());
      if (concurrent) continue;

      const lastEventAt = (session.lastEventAt ?? session.startedAt).getTime();
      const previous = lastViewByEpisode.get(session.episodeId);
      if (previous && start - previous.lastEventAt <= REOPEN_MERGE_MS) {
        previous.watchedMs += session.watchedMs;
        previous.maxReachedMs = Math.max(previous.maxReachedMs, session.maxReachedMs);
        previous.lastEventAt = Math.max(previous.lastEventAt, lastEventAt);
        continue;
      }
      const view = { first: session, watchedMs: session.watchedMs, maxReachedMs: session.maxReachedMs, lastEventAt };
      lastViewByEpisode.set(session.episodeId, view);
      views.push(view);
    }
  }

  return views.map(({ first, watchedMs, maxReachedMs }) => {
    const durationMs = first.durationMs;
    return {
      episodeId: first.episodeId,
      startedAt: first.startedAt,
      durationMs,
      watchMs: Math.min(watchedMs, durationMs),
      bucket: Math.floor(Math.min(maxReachedMs, durationMs) * REACH_BUCKETS / durationMs),
    };
  });
}

/** Rows for one KST day from views whose first session started in `[from, to)`. Sorted by episode id, then bucket. */
export function aggregateEpisodeDay(views: View[], from: Date, to: Date): {
  stats: EpisodeDailyStatRow[];
  reach: EpisodeDailyReachRow[];
} {
  const stats = new Map<number, EpisodeDailyStatRow>();
  const reach = new Map<number, number[]>();
  for (const view of views) {
    const start = view.startedAt.getTime();
    if (start < from.getTime() || start >= to.getTime()) continue;
    const row = stats.get(view.episodeId) ?? {
      episodeId: view.episodeId, views: 0, engagedViews: 0, completions: 0, watchMs: 0, durationMsSum: 0,
    };
    row.views += 1;
    if (view.watchMs >= ENGAGED_WATCH_MS) row.engagedViews += 1;
    if (view.bucket >= COMPLETION_BUCKET) row.completions += 1;
    row.watchMs += view.watchMs;
    row.durationMsSum += view.durationMs;
    stats.set(view.episodeId, row);
    const counts = reach.get(view.episodeId) ?? Array.from({ length: REACH_BUCKETS + 1 }, () => 0);
    for (let bucket = 0; bucket <= view.bucket; bucket += 1) counts[bucket] += 1;
    reach.set(view.episodeId, counts);
  }
  const episodeIds = [...stats.keys()].sort((left, right) => left - right);
  return {
    stats: episodeIds.map((episodeId) => stats.get(episodeId)!),
    reach: episodeIds.flatMap((episodeId) =>
      reach.get(episodeId)!.map((reachedViews, bucket) => ({ episodeId, bucket, reachedViews }))),
  };
}
