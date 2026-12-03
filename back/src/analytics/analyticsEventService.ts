import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { acceptEvents, type EventBatch, type PlaybackEvent } from './analyticsEvents.js';

/**
 * `watchedMs` is media time played, so 2x playback covers media twice as fast as wall time. The server caps it at
 * the wall time since issue multiplied by the fastest speed the player offers.
 */
export const MAX_PLAYBACK_RATE = 2;

// Raw SQL: MySQL evaluates single-table UPDATE assignments left to right, and `last_played_at` must compare against
// the stored `watched_ms` before this statement raises it. QueryBuilder does not guarantee SET order, so the order is
// written out here. Install-ID binding, time clamping, and the monotonic updates stay in one statement so concurrent
// batches never read-modify-write the row.
const APPLY_PLAYBACK_EVENT_SQL = `
UPDATE playback_sessions
SET
  install_id = COALESCE(install_id, ?),
  started_at = IF(?, LEAST(COALESCE(started_at, GREATEST(created_at, ?)), GREATEST(created_at, ?)), started_at),
  last_played_at = CASE
    WHEN LEAST(?, GREATEST(0, TIMESTAMPDIFF(MICROSECOND, created_at, ?) DIV 1000) * ?) > watched_ms
      THEN GREATEST(created_at, ?)
    WHEN watched_ms > 0 AND LEAST(?, GREATEST(0, TIMESTAMPDIFF(MICROSECOND, created_at, ?) DIV 1000) * ?) = watched_ms
      AND GREATEST(created_at, ?) < last_played_at
      THEN GREATEST(created_at, ?)
    ELSE last_played_at
  END,
  watched_ms = GREATEST(watched_ms, LEAST(?, GREATEST(0, TIMESTAMPDIFF(MICROSECOND, created_at, ?) DIV 1000) * ?)),
  max_reached_ms = GREATEST(max_reached_ms, LEAST(?, duration_ms)),
  last_event_at = GREATEST(COALESCE(last_event_at, GREATEST(created_at, ?)), GREATEST(created_at, ?)),
  ended_at = IF(?, LEAST(COALESCE(ended_at, GREATEST(created_at, ?)), GREATEST(created_at, ?)), ended_at),
  updated_at = ?
WHERE uuid = ?
  AND (install_id IS NULL OR install_id = ?)
  AND (ended_at IS NULL OR GREATEST(created_at, ?) <= ended_at)`;

/** Parameters in the order of `APPLY_PLAYBACK_EVENT_SQL`. Exported for the unit test. */
export function playbackEventParameters(event: PlaybackEvent, installId: string, receivedAt: Date): unknown[] {
  const at = event.occurredAt;
  const startsPlayback = event.type === 'playback_start' || event.watchedMs > 0 || event.maxReachedMs > 0;
  const watched = [event.watchedMs, receivedAt, MAX_PLAYBACK_RATE];
  return [
    installId,
    startsPlayback ? 1 : 0, at, at,
    ...watched, at,
    ...watched, at, at,
    ...watched,
    event.maxReachedMs,
    at, at,
    event.type === 'playback_end' ? 1 : 0, at, at,
    receivedAt,
    event.playbackSessionId,
    installId,
    at,
  ];
}

@Injectable()
export class AnalyticsEventService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Stores the accepted events of a valid batch. Each playback event is one monotonic UPDATE of its session row, so
   * retries, duplicates, and reordering give the same row. Unknown sessions, another install's session, and events
   * after the session end update no row and are dropped silently.
   */
  async record(batch: EventBatch, receivedAt = new Date()): Promise<void> {
    for (const event of acceptEvents(batch, receivedAt)) {
      // TODO(analytics phase 2): store feed_impression in feed_impressions with eventId de-duplication.
      if (event.type === 'feed_impression') continue;
      await this.dataSource.query(APPLY_PLAYBACK_EVENT_SQL, playbackEventParameters(event, batch.installId, receivedAt));
    }
  }
}
