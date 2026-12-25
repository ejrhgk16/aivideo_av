import {
  MemoryRateLimitStore,
  type RateLimitStore,
} from '../common/http/rateLimitStore.js';

/**
 * Allows `limit` hits per key in a fixed window that starts with the first hit.
 * Counts in this process (MemoryRateLimitStore) unless a shared store is passed: several API instances each keep
 * their own counters, so the effective limit grows with the instance count. REDIS_URL is used only by the login limit.
 */
export class FixedWindowLimiter {
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly store: RateLimitStore = new MemoryRateLimitStore(),
  ) {}

  /** Counts one hit. Resolves 0 while the key is within the limit, otherwise seconds until its window resets. */
  hit(key: string, now = Date.now()): Promise<number> {
    return this.store.consume([{ key, limit: this.limit }], this.windowMs, now);
  }
}
