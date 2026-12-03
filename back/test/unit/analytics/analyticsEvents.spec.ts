import { describe, expect, it } from 'vitest';
import {
  acceptEvents,
  correctOccurredAt,
  parseBatch,
  parseEvent,
  parseUtcTimestamp,
} from '../../../src/analytics/analyticsEvents.js';

const INSTALL = '3f6c1d2a-8b4e-4c7f-9a1d-2e5b7c9d0f13';
const SESSION = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
const event = (overrides: Record<string, unknown> = {}) => ({
  eventId: '5a7c2e14-93d1-4b6f-a0e8-7f2c4d9b1e35',
  type: 'playback_progress',
  occurredAt: '2026-11-25T02:59:30.000Z',
  playbackSessionId: SESSION,
  watchedMs: 10000,
  maxReachedMs: 10000,
  ...overrides,
});
const batch = (overrides: Record<string, unknown> = {}) => ({
  installId: INSTALL, sentAt: '2026-11-25T03:00:10.000Z', events: [event()], ...overrides,
});

describe('analytics batch validation (whole request → 400)', () => {
  it('accepts a valid batch and normalizes the install ID', () => {
    const parsed = parseBatch(batch({ installId: INSTALL.toUpperCase() }));
    expect(parsed).toEqual({ installId: INSTALL, sentAt: new Date('2026-11-25T03:00:10.000Z'), events: [event()] });
  });

  it.each([
    ['not an object', null],
    ['an array', [batch()]],
    ['missing installId', { sentAt: '2026-11-25T03:00:10.000Z', events: [event()] }],
    ['non-UUID installId', batch({ installId: 'device-123' })],
    ['sentAt without Z', batch({ sentAt: '2026-11-25T03:00:10.000+09:00' })],
    ['impossible sentAt date', batch({ sentAt: '2026-02-30T03:00:10.000Z' })],
    ['events not an array', batch({ events: {} })],
    ['zero events', batch({ events: [] })],
    ['51 events', batch({ events: Array.from({ length: 51 }, () => event()) })],
  ])('rejects %s', (_name, body) => {
    expect(parseBatch(body)).toBeNull();
  });

  it('accepts exactly 50 events', () => {
    expect(parseBatch(batch({ events: Array.from({ length: 50 }, () => event()) }))).not.toBeNull();
  });
});

describe('analytics event validation (only that event is dropped)', () => {
  it.each([
    ['non-object', 'x'],
    ['bad eventId', event({ eventId: 'abc' })],
    ['unknown type', event({ type: 'playback_seek' })],
    ['uppercase type', event({ type: 'PLAYBACK_PROGRESS' })],
    ['bad occurredAt', event({ occurredAt: '2026-11-25 02:59:30' })],
    ['bad session ID', event({ playbackSessionId: 'nope' })],
    ['missing watchedMs', event({ watchedMs: undefined })],
    ['fractional watchedMs', event({ watchedMs: 1.5 })],
    ['negative maxReachedMs', event({ maxReachedMs: -1 })],
    ['maxReachedMs over int range', event({ maxReachedMs: 2_147_483_648 })],
    ['string watchedMs', event({ watchedMs: '100' })],
    ['impression feedPosition 0', { ...event({ type: 'feed_impression' }), dramaUuid: SESSION, feedPosition: 0 }],
  ])('drops %s', (_name, value) => {
    expect(parseEvent(value)).toBeNull();
  });

  it('accepts playback_start without counters and ignores unknown fields', () => {
    expect(parseEvent({ ...event({ type: 'playback_start', watchedMs: undefined, maxReachedMs: undefined }), extra: true }))
      .toEqual({
        eventId: '5a7c2e14-93d1-4b6f-a0e8-7f2c4d9b1e35', type: 'playback_start',
        occurredAt: new Date('2026-11-25T02:59:30.000Z'), playbackSessionId: SESSION, watchedMs: 0, maxReachedMs: 0,
      });
  });

  it('parses only real UTC timestamps', () => {
    expect(parseUtcTimestamp('2026-11-25T02:59:30Z')?.toISOString()).toBe('2026-11-25T02:59:30.000Z');
    expect(parseUtcTimestamp('2026-11-25T02:59:30.5Z')?.toISOString()).toBe('2026-11-25T02:59:30.500Z');
    expect(parseUtcTimestamp('2026-11-25T24:00:00Z')).toBeNull();
    expect(parseUtcTimestamp(1764039570000)).toBeNull();
  });
});

describe('client clock correction', () => {
  const received = new Date('2026-11-25T03:00:00.000Z');

  it('shifts every event by receivedAt − sentAt so gaps are kept', () => {
    // Device clock is 10 minutes fast.
    const sentAt = new Date('2026-11-25T03:10:00.000Z');
    expect(correctOccurredAt(new Date('2026-11-25T03:09:30.000Z'), sentAt, received)?.toISOString())
      .toBe('2026-11-25T02:59:30.000Z');
    expect(correctOccurredAt(new Date('2026-11-25T03:09:50.000Z'), sentAt, received)?.toISOString())
      .toBe('2026-11-25T02:59:50.000Z');
  });

  it('clamps a corrected time after receipt to the receipt time', () => {
    expect(correctOccurredAt(new Date('2026-11-25T03:00:05.000Z'), received, received)).toEqual(received);
  });

  it('drops events more than 48 hours before receipt', () => {
    const sentAt = received;
    expect(correctOccurredAt(new Date('2026-11-23T03:00:00.000Z'), sentAt, received)?.toISOString())
      .toBe('2026-11-23T03:00:00.000Z');
    expect(correctOccurredAt(new Date('2026-11-23T02:59:59.999Z'), sentAt, received)).toBeNull();
  });

  it('accepts valid events once per eventId and drops invalid and expired ones', () => {
    const parsed = parseBatch(batch({
      sentAt: '2026-11-25T03:00:00.000Z',
      events: [
        event(),
        event({ watchedMs: 20000 }),
        event({ eventId: 'c2e81f47-6b3a-4d95-8e07-1a4f9c3b2d68', type: 'playback_rewind' }),
        event({ eventId: '7e4d0b92-2f5c-4a18-b6e3-9c1a7f0d4e52', occurredAt: '2026-11-20T00:00:00.000Z' }),
        event({ eventId: '0b9e4f6a-1c2d-4e3f-8a5b-6c7d8e9f0a1b', type: 'playback_end', watchedMs: 30000 }),
      ],
    }))!;
    const accepted = acceptEvents(parsed, received);
    expect(accepted.map(({ type, watchedMs }) => [type, watchedMs])).toEqual([
      ['playback_progress', 10000],
      ['playback_end', 30000],
    ]);
  });
});
