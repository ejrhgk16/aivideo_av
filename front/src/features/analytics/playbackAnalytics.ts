import type { PlaybackEventInput } from './analyticsQueue';

export const PROGRESS_INTERVAL_MS = 10_000;
/** A forward jump within this slack (or 2 × playback rate seconds) still counts as continuous playback. */
const CONTINUITY_SLACK_SECONDS = 2;
/** How far before the furthest reached point playback may resume and still extend it (re-buffer, small rewind). */
const REACH_RESUME_SLACK_MS = 1_000;

type Options = {
  playbackSessionId: string;
  durationMs: number;
  enqueue: (event: PlaybackEventInput) => void;
  /** Sends queued events now (playback end). */
  flush: () => void;
  now?: () => number;
};

/**
 * Metrics for one focused main-episode playback session (`playbackSessionId` from the playback API).
 * - playback_start once, when the first frame plays; progress/end only after it.
 * - watchedMs: media time actually played (contiguous samples only; pause, seek, and buffering add nothing).
 * - maxReachedMs: furthest point reached by contiguous forward playback; forward seeks do not count.
 * - progress every 10s of playing, on pause and background; end once when the screen loses focus or fails.
 */
export function createPlaybackAnalyticsTracker({ playbackSessionId, durationMs, enqueue, flush, now = Date.now }: Options) {
  let started = false;
  let ended = false;
  let watchedMs = 0;
  let maxReachedMs = 0;
  let lastSeconds: number | null = null;
  let lastProgressAt = 0;
  const counters = () => ({ playbackSessionId, watchedMs: Math.round(watchedMs), maxReachedMs: Math.round(maxReachedMs) });
  const progress = () => {
    if (!started || ended) return;
    lastProgressAt = now();
    enqueue({ type: 'playback_progress', ...counters() });
  };

  return {
    /** A time update while the video is playing (seconds). `continuous` is false while seeking or not playing. */
    sample(currentSeconds: number, playbackRate: number, continuous: boolean) {
      if (ended || !Number.isFinite(currentSeconds)) return;
      if (!continuous) {
        lastSeconds = null;
        return;
      }
      if (!started) {
        started = true;
        lastProgressAt = now();
        enqueue({ type: 'playback_start', playbackSessionId });
      }
      const previous = lastSeconds;
      lastSeconds = currentSeconds;
      if (previous === null) return;
      const delta = currentSeconds - previous;
      if (delta <= 0 || delta > Math.max(CONTINUITY_SLACK_SECONDS, playbackRate * 2)) return;
      watchedMs += delta * 1000;
      if (previous * 1000 <= maxReachedMs + REACH_RESUME_SLACK_MS) {
        maxReachedMs = Math.min(durationMs, Math.max(maxReachedMs, currentSeconds * 1000));
      }
      if (now() - lastProgressAt >= PROGRESS_INTERVAL_MS) progress();
    },
    /** Playback paused, seeked, or stopped sampling: the next sample starts a new continuous run. */
    interrupt() {
      lastSeconds = null;
    },
    pause() {
      lastSeconds = null;
      progress();
    },
    background() {
      lastSeconds = null;
      progress();
    },
    /** The end card appeared: the whole video counts as reached. */
    reachEnd() {
      if (!started || ended) return;
      maxReachedMs = durationMs;
      progress();
    },
    /** Screen lost focus, playback failed, or the episode changed. No events for this session afterwards. */
    end() {
      if (ended) return;
      if (started) enqueue({ type: 'playback_end', ...counters() });
      ended = true;
      flush();
    },
    snapshot: () => ({ started, ended, ...counters() }),
  };
}
