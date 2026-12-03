import { Logger } from '@nestjs/common';
import { createClient } from 'redis';

export type RateLimitEntry = { key: string; limit: number };

/**
 * Fixed-window counters behind the request limits (login failures, playback session issue, analytics events).
 * A key's window starts with its first counted hit and lasts `windowMs`. Methods never reject: a store that
 * cannot reach its backend handles that itself (see RedisRateLimitStore).
 */
export interface RateLimitStore {
  /**
   * If any key already holds `limit` hits in its window, counts nothing and returns the seconds (at least 1) until
   * the last of those windows resets. Otherwise counts one hit on every key and returns 0. Atomic across the keys.
   */
  consume(
    entries: readonly RateLimitEntry[],
    windowMs: number,
    now?: number,
  ): Promise<number>;
  /** Takes one counted hit back from each key that has a live window (a reserved attempt that was not a failure). */
  release(keys: readonly string[], now?: number): Promise<void>;
  /** Drops the keys' windows. */
  reset(keys: readonly string[]): Promise<void>;
  close(): Promise<void>;
}

type Window = { count: number; resetAt: number };

/** Counters in this process only: several API instances each keep their own, so limits grow with the instance count. */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly windows = new Map<string, Window>();

  async consume(
    entries: readonly RateLimitEntry[],
    windowMs: number,
    now = Date.now(),
  ): Promise<number> {
    if (this.windows.size > 10_000) this.removeExpired(now);
    let blockedUntil = 0;
    for (const { key, limit } of entries) {
      const window = this.live(key, now);
      if (window && window.count >= limit)
        blockedUntil = Math.max(blockedUntil, window.resetAt);
    }
    if (blockedUntil > 0)
      return Math.max(1, Math.ceil((blockedUntil - now) / 1000));
    for (const { key } of entries) {
      const window = this.live(key, now);
      if (window) window.count += 1;
      else this.windows.set(key, { count: 1, resetAt: now + windowMs });
    }
    return 0;
  }

  async release(keys: readonly string[], now = Date.now()): Promise<void> {
    for (const key of keys) {
      const window = this.live(key, now);
      if (window && window.count > 0) window.count -= 1;
    }
  }

  async reset(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.windows.delete(key);
  }

  async close(): Promise<void> {}

  private live(key: string, now: number): Window | undefined {
    const window = this.windows.get(key);
    return window && window.resetAt > now ? window : undefined;
  }

  private removeExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}

/** KEYS: counters. ARGV[1]: window ms, ARGV[i + 1]: limit of KEYS[i]. Same rule as MemoryRateLimitStore.consume. */
const CONSUME_SCRIPT = `
local wait = 0
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i + 1]) then
    wait = math.max(wait, redis.call('PTTL', key))
  end
end
if wait > 0 then return wait end
for _, key in ipairs(KEYS) do
  if redis.call('INCR', key) == 1 then redis.call('PEXPIRE', key, ARGV[1]) end
end
return 0`;

const RELEASE_SCRIPT = `
for _, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') > 0 then redis.call('DECR', key) end
end
return 0`;

/** The part of the node-redis client the store uses, so unit tests can pass a fake. */
export type RedisScriptClient = {
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown>;
  del(keys: string[]): Promise<unknown>;
  close(): Promise<unknown>;
};

/**
 * Counters shared by every API instance through Redis. Each operation is one Lua script, so the check and the count
 * cannot interleave with another instance. Keys are prefixed with `prefix`; callers that consume several keys at once
 * put the same `{hash tag}` in them so the script also works on Redis Cluster.
 *
 * When Redis fails (down, timeout, bad URL) the operation falls back to an in-process MemoryRateLimitStore instead of
 * rejecting: login stays available and keeps today's single-instance protection rather than failing closed (every
 * login 500) or open (no limit). The switch and the recovery are logged once each.
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly fallback = new MemoryRateLimitStore();
  private degraded = false;

  constructor(
    private readonly client: RedisScriptClient,
    private readonly prefix: string,
    private readonly logger = new Logger(RedisRateLimitStore.name),
  ) {}

  consume(
    entries: readonly RateLimitEntry[],
    windowMs: number,
    now = Date.now(),
  ): Promise<number> {
    return this.run(
      async () => {
        const waitMs = Number(
          await this.client.eval(CONSUME_SCRIPT, {
            keys: entries.map(({ key }) => this.prefix + key),
            arguments: [
              String(windowMs),
              ...entries.map(({ limit }) => String(limit)),
            ],
          }),
        );
        return waitMs > 0 ? Math.ceil(waitMs / 1000) : 0;
      },
      () => this.fallback.consume(entries, windowMs, now),
    );
  }

  release(keys: readonly string[], now = Date.now()): Promise<void> {
    return this.run(
      async () => {
        await this.client.eval(RELEASE_SCRIPT, {
          keys: keys.map((key) => this.prefix + key),
          arguments: [],
        });
      },
      () => this.fallback.release(keys, now),
    );
  }

  reset(keys: readonly string[]): Promise<void> {
    return this.run(
      async () => {
        await this.client.del(keys.map((key) => this.prefix + key));
      },
      () => this.fallback.reset(keys),
    );
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined);
  }

  private async run<T>(
    primary: () => Promise<T>,
    fallback: () => Promise<T>,
  ): Promise<T> {
    try {
      const result = await primary();
      if (this.degraded) {
        this.degraded = false;
        this.logger.log(
          'Redis is reachable again; rate limits are shared across instances.',
        );
      }
      return result;
    } catch (error) {
      if (!this.degraded) {
        this.degraded = true;
        this.logger.error(
          `Redis rate limit store failed (${error instanceof Error ? error.message : String(error)}); ` +
            'counting in this process until Redis recovers.',
        );
      }
      return fallback();
    }
  }
}

/**
 * Redis when `redisUrl` is set, otherwise memory. The client fails commands at once while disconnected
 * (no offline queue) and after 1 s, so an outage falls back to memory instead of holding the request.
 */
export function createRateLimitStore(
  redisUrl: string | undefined,
  prefix: string,
): RateLimitStore {
  if (!redisUrl?.trim()) return new MemoryRateLimitStore();
  const logger = new Logger(RedisRateLimitStore.name);
  const client = createClient({
    url: redisUrl.trim(),
    disableOfflineQueue: true,
    commandOptions: { timeout: 1000 },
    socket: { connectTimeout: 2000 },
  });
  // Connection errors also surface on the next command, which logs them; the listener keeps them from crashing the process.
  client.on('error', () => undefined);
  client.connect().catch((error: unknown) => {
    logger.error(
      `Redis connection failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  return new RedisRateLimitStore(client, prefix, logger);
}
