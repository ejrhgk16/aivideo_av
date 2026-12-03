/** Pure parsing, validation, and clock correction for `POST /analytics/events`. */

export const MAX_EVENTS_PER_BATCH = 50;
/** Events whose corrected time is older than this before receipt are dropped. */
export const MAX_EVENT_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_INT = 2_147_483_647;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

export type EventBatch = { installId: string; sentAt: Date; events: unknown[] };

export type PlaybackEventType = 'playback_start' | 'playback_progress' | 'playback_end';

export type PlaybackEvent = {
  eventId: string;
  type: PlaybackEventType;
  occurredAt: Date;
  playbackSessionId: string;
  watchedMs: number;
  maxReachedMs: number;
};

/** Phase 1 stores playback only. `feed_impression` is validated but not stored until phase 2 adds `feed_impressions`. */
export type FeedImpressionEvent = {
  eventId: string;
  type: 'feed_impression';
  occurredAt: Date;
  dramaUuid: string;
  feedPosition: number;
};

export type AnalyticsEvent = PlaybackEvent | FeedImpressionEvent;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** ISO 8601 UTC with `Z` and a real calendar date/time (rejects 2026-02-30T…, 24:00, offsets). */
export function parseUtcTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = UTC_TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = '0'] = match;
  const ms = Number(fraction.padEnd(3, '0'));
  const time = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), ms);
  const date = new Date(time);
  if (Number.isNaN(time) || date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
      date.getUTCDate() !== Number(day) || date.getUTCHours() !== Number(hour) || date.getUTCMinutes() !== Number(minute) ||
      date.getUTCSeconds() !== Number(second)) {
    return null;
  }
  return date;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** Batch-level shape. `null` means the whole request is rejected with 400 and nothing is stored. */
export function parseBatch(body: unknown): EventBatch | null {
  if (!isObject(body)) return null;
  const { installId, sentAt, events } = body;
  const sent = parseUtcTimestamp(sentAt);
  if (!isUuid(installId) || sent === null) return null;
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS_PER_BATCH) return null;
  return { installId: installId.toLowerCase(), sentAt: sent, events };
}

/** Event-level shape. `null` means only this event is dropped (unknown types included). Unknown fields are ignored. */
export function parseEvent(value: unknown): AnalyticsEvent | null {
  if (!isObject(value) || !isUuid(value.eventId)) return null;
  const occurredAt = parseUtcTimestamp(value.occurredAt);
  if (occurredAt === null) return null;
  const eventId = value.eventId.toLowerCase();

  if (value.type === 'feed_impression') {
    if (!isUuid(value.dramaUuid) || !isIntInRange(value.feedPosition, 1, 1000)) return null;
    return { eventId, type: 'feed_impression', occurredAt, dramaUuid: value.dramaUuid.toLowerCase(), feedPosition: value.feedPosition };
  }
  if (value.type !== 'playback_start' && value.type !== 'playback_progress' && value.type !== 'playback_end') return null;
  if (!isUuid(value.playbackSessionId)) return null;
  const playbackSessionId = value.playbackSessionId.toLowerCase();
  if (value.type === 'playback_start') {
    return { eventId, type: value.type, occurredAt, playbackSessionId, watchedMs: 0, maxReachedMs: 0 };
  }
  if (!isIntInRange(value.watchedMs, 0, MAX_INT) || !isIntInRange(value.maxReachedMs, 0, MAX_INT)) return null;
  return { eventId, type: value.type, occurredAt, playbackSessionId, watchedMs: value.watchedMs, maxReachedMs: value.maxReachedMs };
}

/**
 * Device clock correction: `occurredAt + (receivedAt − sentAt)` keeps the gaps between events of one batch.
 * Later than receipt → receipt time. More than 48 hours before receipt → `null` (dropped).
 */
export function correctOccurredAt(occurredAt: Date, sentAt: Date, receivedAt: Date): Date | null {
  const corrected = occurredAt.getTime() + (receivedAt.getTime() - sentAt.getTime());
  if (corrected < receivedAt.getTime() - MAX_EVENT_AGE_MS) return null;
  return new Date(Math.min(corrected, receivedAt.getTime()));
}

/** Valid, time-corrected events with duplicate `eventId`s in the same batch removed (first one wins). */
export function acceptEvents(batch: EventBatch, receivedAt: Date): AnalyticsEvent[] {
  const seen = new Set<string>();
  const accepted: AnalyticsEvent[] = [];
  for (const raw of batch.events) {
    const event = parseEvent(raw);
    if (event === null || seen.has(event.eventId)) continue;
    seen.add(event.eventId);
    const occurredAt = correctOccurredAt(event.occurredAt, batch.sentAt, receivedAt);
    if (occurredAt === null) continue;
    accepted.push({ ...event, occurredAt });
  }
  return accepted;
}
