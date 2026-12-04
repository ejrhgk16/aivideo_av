import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { withRequestTimeout } from '../../common/http/requestTimeout';
import { getInstallId } from './installId';

export type PlaybackEventType = 'playback_start' | 'playback_progress' | 'playback_end';

export type PlaybackEventInput =
  | { type: 'playback_start'; playbackSessionId: string }
  | { type: 'playback_progress' | 'playback_end'; playbackSessionId: string; watchedMs: number; maxReachedMs: number };

type QueuedEvent = PlaybackEventInput & { eventId: string; occurredAtMs: number };

type Timer = {
  set(callback: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
};

type QueueOptions = {
  baseUrl: string;
  fetcher?: typeof fetch;
  installId?: () => string;
  now?: () => number;
  timer?: Timer;
  newEventId?: () => string;
};

export const FLUSH_INTERVAL_MS = 12_000;
export const MAX_BATCH = 50;
export const MAX_EVENT_AGE_MS = 48 * 60 * 60 * 1000;
export const MAX_QUEUED_EVENTS = 1000;
const MAX_BACKOFF_MS = 5 * 60_000;

const defaultTimer: Timer = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Batches analytics events to `POST /analytics/events` every 12s, on background, and when playback ends.
 * Phase 1 keeps the queue in memory only: events not yet sent are lost when the app process ends.
 * TODO(analytics phase 3): persist the queue (SecureStore/AsyncStorage-like storage, web localStorage) for offline resend.
 *
 * Requests carry no Authorization: phase 1 sends playback events only, and their user was fixed when the playback
 * API issued the session, so a 401/refresh path is not needed.
 */
export function createAnalyticsQueue({
  baseUrl,
  fetcher = fetch,
  installId = getInstallId,
  now = Date.now,
  timer = defaultTimer,
  newEventId = randomUUID,
}: QueueOptions) {
  const root = baseUrl.replace(/\/+$/, '');
  let events: QueuedEvent[] = [];
  let handle: unknown;
  let inFlight: Promise<void> | null = null;
  let failures = 0;

  function schedule(delayMs: number) {
    if (handle !== undefined || events.length === 0) return;
    handle = timer.set(() => {
      handle = undefined;
      void flush();
    }, delayMs);
  }

  /** 'sent' | 'drop' (400/413/other 4xx: the batch is not retried) | 'retry' (429, 5xx, network). */
  async function send(batch: QueuedEvent[]): Promise<'sent' | 'drop' | 'retry'> {
    const body = {
      installId: installId(),
      // A new sentAt per attempt; reusing the first attempt's value would shift corrected times by the retry delay.
      sentAt: new Date(now()).toISOString(),
      events: batch.map(({ occurredAtMs, ...event }) => ({ ...event, occurredAt: new Date(occurredAtMs).toISOString() })),
    };
    try {
      const response = await withRequestTimeout((signal) => fetcher(`${root}/analytics/events`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        // Lets the last batch leave when a web page is closed; native fetch ignores it.
        keepalive: true,
      }));
      if (response.ok) return 'sent';
      if (response.status === 429 || response.status >= 500) return 'retry';
      return 'drop';
    } catch {
      return 'retry';
    }
  }

  async function drain(): Promise<void> {
    while (events.length > 0) {
      const cutoff = now() - MAX_EVENT_AGE_MS;
      events = events.filter((event) => event.occurredAtMs >= cutoff);
      const batch = events.slice(0, MAX_BATCH);
      if (batch.length === 0) return;
      const result = await send(batch);
      if (result === 'retry') {
        failures += 1;
        schedule(Math.min(FLUSH_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS));
        return;
      }
      failures = 0;
      const done = new Set(batch);
      events = events.filter((event) => !done.has(event));
    }
  }

  function flush(): Promise<void> {
    if (!root) return Promise.resolve();
    if (handle !== undefined) {
      timer.clear(handle);
      handle = undefined;
    }
    if (inFlight) return inFlight.then(() => flush());
    inFlight = drain().finally(() => {
      inFlight = null;
      schedule(FLUSH_INTERVAL_MS);
    });
    return inFlight;
  }

  return {
    enqueue(event: PlaybackEventInput) {
      events.push({ ...event, eventId: newEventId(), occurredAtMs: now() });
      if (events.length > MAX_QUEUED_EVENTS) events = events.slice(events.length - MAX_QUEUED_EVENTS);
      schedule(FLUSH_INTERVAL_MS);
    },
    flush,
    size: () => events.length,
  };
}

let sharedQueue: ReturnType<typeof createAnalyticsQueue> | null = null;

/** App-wide queue. Created on first use; sends what it has whenever the app leaves the foreground. */
export function analyticsQueue() {
  if (sharedQueue === null) {
    const queue = createAnalyticsQueue({ baseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? '' });
    AppState.addEventListener('change', (state) => {
      if (state !== 'active') void queue.flush();
    });
    sharedQueue = queue;
  }
  return sharedQueue;
}
