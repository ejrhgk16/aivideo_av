import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { createAnalyticsQueue, MAX_EVENT_AGE_MS } from '@/features/analytics/analyticsQueue';
import { getInstallId, resetInstallIdForTests } from '@/features/analytics/installId';
import { createPlaybackAnalyticsTracker } from '@/features/analytics/playbackAnalytics';

jest.mock('expo-secure-store', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const INSTALL = '3f6c1d2a-8b4e-4c7f-9a1d-2e5b7c9d0f13';
const SESSION = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

describe('install ID', () => {
  beforeEach(() => resetInstallIdForTests());

  it('creates a random UUID once and keeps it in SecureStore', () => {
    jest.mocked(SecureStore.getItem).mockReturnValue(null);
    jest.mocked(randomUUID).mockReturnValue(INSTALL);

    expect(getInstallId()).toBe(INSTALL);
    expect(getInstallId()).toBe(INSTALL);
    expect(SecureStore.setItem).toHaveBeenCalledTimes(1);
    expect(SecureStore.setItem).toHaveBeenCalledWith('analytics.installId', INSTALL);
  });

  it('reuses the stored ID across launches and replaces a corrupt value', () => {
    jest.mocked(SecureStore.getItem).mockReturnValue(INSTALL.toUpperCase());
    expect(getInstallId()).toBe(INSTALL);
    expect(SecureStore.setItem).not.toHaveBeenCalled();

    resetInstallIdForTests();
    jest.mocked(SecureStore.getItem).mockReturnValue('not-a-uuid');
    jest.mocked(randomUUID).mockReturnValue(SESSION);
    expect(getInstallId()).toBe(SESSION);
  });

  it('still returns an ID for this run when storage fails', () => {
    jest.mocked(SecureStore.getItem).mockImplementation(() => { throw new Error('locked'); });
    jest.mocked(SecureStore.setItem).mockImplementation(() => { throw new Error('locked'); });
    jest.mocked(randomUUID).mockReturnValue(INSTALL);
    expect(getInstallId()).toBe(INSTALL);
  });
});

function manualTimer() {
  const pending: { callback: () => void; delayMs: number }[] = [];
  return {
    pending,
    set: (callback: () => void, delayMs: number) => { const entry = { callback, delayMs }; pending.push(entry); return entry; },
    clear: (handle: unknown) => { const index = pending.indexOf(handle as never); if (index >= 0) pending.splice(index, 1); },
  };
}

function setup(statuses: (number | Error)[]) {
  let clock = Date.parse('2026-11-25T03:00:00.000Z');
  let ids = 0;
  const requests: { url: string; init: RequestInit; body: any }[] = [];
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    requests.push({ url, init, body: JSON.parse(String(init.body)) });
    const next = statuses.shift() ?? 204;
    if (next instanceof Error) throw next;
    return { ok: next >= 200 && next < 300, status: next } as Response;
  });
  const timer = manualTimer();
  const queue = createAnalyticsQueue({
    baseUrl: 'https://api.example.test/', fetcher: fetcher as unknown as typeof fetch,
    installId: () => INSTALL, now: () => clock, timer, newEventId: () => `event-${++ids}`,
  });
  return { queue, requests, timer, advance: (ms: number) => { clock += ms; } };
}

describe('analytics queue', () => {
  it('sends a batch with installId, a fresh sentAt, and lowercase event types, without Authorization', async () => {
    const { queue, requests, timer, advance } = setup([204]);
    queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    advance(1000);
    queue.enqueue({ type: 'playback_progress', playbackSessionId: SESSION, watchedMs: 1000, maxReachedMs: 1000 });
    expect(timer.pending.map((entry) => entry.delayMs)).toEqual([12_000]);
    advance(500);

    await queue.flush();

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://api.example.test/analytics/events');
    expect(requests[0].init).toMatchObject({ method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' } });
    expect(requests[0].body).toEqual({
      installId: INSTALL,
      sentAt: '2026-11-25T03:00:01.500Z',
      events: [
        { eventId: 'event-1', type: 'playback_start', occurredAt: '2026-11-25T03:00:00.000Z', playbackSessionId: SESSION },
        { eventId: 'event-2', type: 'playback_progress', occurredAt: '2026-11-25T03:00:01.000Z', playbackSessionId: SESSION, watchedMs: 1000, maxReachedMs: 1000 },
      ],
    });
    expect(queue.size()).toBe(0);
  });

  it('keeps events on 429, 5xx, and network errors and resends them with the same eventId and a new sentAt', async () => {
    const { queue, requests, timer, advance } = setup([429, 503, new TypeError('offline'), 204]);
    queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    await queue.flush();
    expect(timer.pending.map((entry) => entry.delayMs)).toEqual([24_000]);
    advance(24_000);
    await queue.flush();
    advance(48_000);
    await queue.flush();
    advance(96_000);
    await queue.flush();

    expect(requests.map((request) => request.body.events[0].eventId)).toEqual(['event-1', 'event-1', 'event-1', 'event-1']);
    expect(new Set(requests.map((request) => request.body.sentAt)).size).toBe(4);
    expect(queue.size()).toBe(0);
  });

  it('drops a batch the server rejects as malformed or too large', async () => {
    const { queue, requests } = setup([400, 413]);
    queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    await queue.flush();
    queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    await queue.flush();
    expect(requests).toHaveLength(2);
    expect(queue.size()).toBe(0);
  });

  it('sends at most 50 events per request and continues with the rest', async () => {
    const { queue, requests } = setup([204, 204]);
    for (let index = 0; index < 51; index += 1) queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    await queue.flush();
    expect(requests.map((request) => request.body.events.length)).toEqual([50, 1]);
  });

  it('never sends events older than 48 hours', async () => {
    const { queue, requests, advance } = setup([new TypeError('offline'), 204]);
    queue.enqueue({ type: 'playback_start', playbackSessionId: SESSION });
    await queue.flush();
    advance(MAX_EVENT_AGE_MS + 1);
    queue.enqueue({ type: 'playback_end', playbackSessionId: SESSION, watchedMs: 0, maxReachedMs: 0 });
    await queue.flush();
    expect(requests[1].body.events.map((event: { type: string }) => event.type)).toEqual(['playback_end']);
  });
});

describe('playback analytics tracker', () => {
  function tracker(durationMs = 60_000) {
    let clock = 0;
    const events: unknown[] = [];
    const flush = jest.fn();
    const subject = createPlaybackAnalyticsTracker({
      playbackSessionId: SESSION, durationMs, enqueue: (event) => events.push(event), flush, now: () => clock,
    });
    return { subject, events, flush, tick: (ms: number) => { clock += ms; } };
  }

  it('sends start on the first playing frame, progress every 10s, and end with the counters once', () => {
    const { subject, events, flush, tick } = tracker();
    subject.sample(0, 1, false);
    expect(events).toEqual([]);
    for (let second = 0; second <= 12; second += 1) {
      subject.sample(second, 1, true);
      tick(1000);
    }
    subject.end();
    subject.end();
    subject.sample(13, 1, true);
    expect(events).toEqual([
      { type: 'playback_start', playbackSessionId: SESSION },
      { type: 'playback_progress', playbackSessionId: SESSION, watchedMs: 10_000, maxReachedMs: 10_000 },
      { type: 'playback_end', playbackSessionId: SESSION, watchedMs: 12_000, maxReachedMs: 12_000 },
    ]);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('does not count paused, seeked, or skipped-ahead time toward watchedMs or maxReachedMs', () => {
    const { subject } = tracker();
    subject.sample(0, 1, true);
    subject.sample(1, 1, true);
    subject.pause();
    subject.sample(30, 1, true); // forward seek, then playback continues from 30s
    subject.sample(31, 1, true);
    subject.sample(31.5, 1, false); // scrubbing
    subject.sample(40, 1, true);
    expect(subject.snapshot()).toMatchObject({ watchedMs: 2_000, maxReachedMs: 1_000 });
  });

  it('counts media time at 2x speed', () => {
    const { subject } = tracker();
    subject.sample(0, 2, true);
    subject.sample(3, 2, true);
    expect(subject.snapshot()).toMatchObject({ watchedMs: 3_000, maxReachedMs: 3_000 });
  });

  it('reports the whole video as reached when the end card appears', () => {
    const { subject, events } = tracker(60_000);
    subject.sample(0, 1, true);
    subject.sample(1, 1, true);
    subject.reachEnd();
    subject.end();
    expect(events.at(-1)).toEqual({ type: 'playback_end', playbackSessionId: SESSION, watchedMs: 1_000, maxReachedMs: 60_000 });
  });

  it('sends nothing for a session that never showed a frame', () => {
    const { subject, events } = tracker();
    subject.pause();
    subject.background();
    subject.reachEnd();
    subject.end();
    expect(events).toEqual([]);
  });
});
