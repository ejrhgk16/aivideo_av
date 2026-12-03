import { randomUUID } from 'node:crypto';
import { readCatalogPages } from './catalogPages.mjs';

const SEEDED_DURATION_MS = 60_000;
const MINUTE = 60_000;

/**
 * Analytics suite fixtures. The playback API issues real sessions (anonymous and logged-in); a session row seeded
 * 10 minutes in the past makes event rules deterministic, because watchedMs is capped by the time since issue.
 * Every row this run touches is found by its owned UUID or by a run-owned install ID and removed in cleanup.
 */
export function createAnalyticsFixtures({ db, baseUrl }) {
  const installs = {
    analyticsInstallId: randomUUID(),
    analyticsAnonymousInstallId: randomUUID(),
    analyticsUserInstallId: randomUUID(),
    analyticsOtherInstallId: randomUUID(),
    analyticsRateInstallId: randomUUID(),
  };
  const seeded = { analyticsSeededSessionUuid: randomUUID(), analyticsClockSessionUuid: randomUUID() };
  let freeEpisode;
  let seededAt;

  return {
    async prepare() {
      const catalog = await readCatalogPages(baseUrl);
      for (const drama of catalog.filter(item => item.previewVideos.length > 0 && item.freeEpisodeCount > 0)) {
        const response = await fetch(`${baseUrl}/dramas/${drama.uuid}`, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) continue;
        const detail = await response.json();
        const episode = detail.episodes.find(item => item.pricePoints === 0 && item.videoUuid);
        if (!episode) continue;
        freeEpisode = { dramaUuid: drama.uuid, previewVideoUuid: drama.previewVideos[0].uuid, uuid: episode.uuid, videoUuid: episode.videoUuid };
        break;
      }
      if (!freeEpisode) throw new Error('A public drama with a preview and a free episode is required for the analytics suite.');
      const [rows] = await db.execute(
        `SELECT video.id AS videoId, video.duration_ms AS durationMs, episode.id AS episodeId, episode.drama_id AS dramaId
         FROM content_videos video INNER JOIN episodes episode ON episode.id = video.content_id
         WHERE video.uuid = ? AND video.content_type = 'EPISODE' AND episode.uuid = ?`,
        [freeEpisode.videoUuid, freeEpisode.uuid],
      );
      if (!rows[0]) throw new Error('Could not resolve the analytics free-episode video.');
      Object.assign(freeEpisode, rows[0]);
      seededAt = new Date(Date.now() - 10 * MINUTE);
      for (const uuid of Object.values(seeded)) {
        await db.execute(
          `INSERT INTO playback_sessions (uuid, video_id, episode_id, drama_id, user_id, install_id, duration_ms, watched_ms, max_reached_ms, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, NULL, ?, 0, 0, ?, ?)`,
          [uuid, freeEpisode.videoId, freeEpisode.episodeId, freeEpisode.dramaId, SEEDED_DURATION_MS, seededAt, seededAt],
        );
      }
      return {
        ...installs,
        ...seeded,
        analyticsSeededDurationMs: String(SEEDED_DURATION_MS),
        analyticsFreeEpisodeUuid: freeEpisode.uuid,
        analyticsPreviewDramaUuid: freeEpisode.dramaUuid,
        analyticsPreviewVideoUuid: freeEpisode.previewVideoUuid,
      };
    },

    /** DB state after the collection: see the request comments in analytics.postman_collection.json. */
    async verify({ entitled }) {
      const near = (actual, expected, label) => {
        if (!actual || Math.abs(new Date(actual).getTime() - expected) > 15_000) {
          throw new Error(`Analytics ${label} was ${actual ? new Date(actual).toISOString() : 'NULL'}; expected about ${new Date(expected).toISOString()}.`);
        }
      };
      const [[session]] = await db.execute(
        'SELECT install_id, started_at, last_played_at, last_event_at, ended_at, watched_ms, max_reached_ms FROM playback_sessions WHERE uuid = ?',
        [seeded.analyticsSeededSessionUuid],
      );
      if (!session || session.install_id !== installs.analyticsInstallId) {
        throw new Error('The seeded session was not bound to the first install ID (or another install overwrote it).');
      }
      // The collection sends events relative to its own clock: start −9m, progress −8m50s, end −8m, late progress now.
      const now = Date.now();
      near(session.started_at, now - 9 * MINUTE, 'started_at');
      near(session.ended_at, now - 8 * MINUTE, 'ended_at');
      near(session.last_played_at, now - 8 * MINUTE, 'last_played_at');
      near(session.last_event_at, now - 8 * MINUTE, 'last_event_at (events after the end must be dropped)');
      if (Number(session.watched_ms) !== 20_000 || Number(session.max_reached_ms) !== SEEDED_DURATION_MS) {
        throw new Error(`Seeded session counters were ${session.watched_ms}/${session.max_reached_ms}; expected 20000/${SEEDED_DURATION_MS}.`);
      }

      const [[clock]] = await db.execute(
        'SELECT install_id, started_at FROM playback_sessions WHERE uuid = ?', [seeded.analyticsClockSessionUuid],
      );
      if (clock?.install_id !== installs.analyticsInstallId) throw new Error('The clock-skew session was not stored.');
      near(clock.started_at, now - 5 * MINUTE, 'clock-corrected started_at');

      const [issued] = await db.execute(
        `SELECT install_id, user_id, video_id, episode_id, drama_id, duration_ms, started_at
         FROM playback_sessions WHERE install_id IN (?, ?)`,
        [installs.analyticsAnonymousInstallId, installs.analyticsUserInstallId],
      );
      const anonymous = issued.find(row => row.install_id === installs.analyticsAnonymousInstallId);
      const user = issued.find(row => row.install_id === installs.analyticsUserInstallId);
      for (const [row, userId, label] of [[anonymous, null, 'anonymous'], [user, entitled.id, 'logged-in']]) {
        if (!row || row.user_id !== userId || row.video_id !== freeEpisode.videoId || row.episode_id !== freeEpisode.episodeId ||
            row.drama_id !== freeEpisode.dramaId || row.duration_ms !== freeEpisode.durationMs || !row.started_at) {
          throw new Error(`The ${label} playback API session was not stored with the server-chosen video and user.`);
        }
      }
      const [otherRows] = await db.execute(
        'SELECT COUNT(*) AS count FROM playback_sessions WHERE install_id IN (?, ?)',
        [installs.analyticsOtherInstallId, installs.analyticsRateInstallId],
      );
      if (Number(otherRows[0].count) !== 0) throw new Error('Events from another install or unknown sessions changed a session.');
    },

    async cleanup() {
      await db.execute(
        `DELETE FROM playback_sessions WHERE uuid IN (?, ?) OR install_id IN (?, ?, ?, ?, ?)`,
        [...Object.values(seeded), ...Object.values(installs)],
      );
    },
  };
}
