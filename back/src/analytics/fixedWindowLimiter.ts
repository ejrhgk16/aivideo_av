type Window = { count: number; resetAt: number };

/**
 * Counts hits per key in a fixed window that starts with the first hit.
 * State lives in this process only (same trade-off as LoginAttemptLimiter): several API instances
 * each keep their own counters, so the effective limit grows with the instance count until a shared store is added.
 */
export class FixedWindowLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(private readonly limit: number, private readonly windowMs: number) {}

  /** Counts one hit. Returns 0 while the key is within the limit, otherwise seconds until its window resets. */
  hit(key: string, now = Date.now()): number {
    if (this.windows.size > 10_000) this.removeExpired(now);
    const window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return 0;
    }
    window.count += 1;
    return window.count > this.limit ? Math.max(1, Math.ceil((window.resetAt - now) / 1000)) : 0;
  }

  private removeExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}
