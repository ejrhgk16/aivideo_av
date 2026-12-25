import { describe, expect, it, vi } from 'vitest';
import {
  createRateLimitStore,
  MemoryRateLimitStore,
  RedisRateLimitStore,
  type RedisScriptClient,
} from '../../../src/common/http/rateLimitStore.js';

describe('MemoryRateLimitStore', () => {
  it('counts every key only when none is at its limit, and reports the latest reset', async () => {
    const store = new MemoryRateLimitStore();
    const entries = [
      { key: 'a', limit: 1 },
      { key: 'b', limit: 3 },
    ];
    expect(await store.consume(entries, 60_000, 0)).toBe(0);
    expect(await store.consume([{ key: 'b', limit: 3 }], 60_000, 10_000)).toBe(
      0,
    );
    expect(await store.consume(entries, 60_000, 20_000)).toBe(40);
    // The refused consume counted nothing on b: one more hit still fits.
    expect(await store.consume([{ key: 'b', limit: 3 }], 60_000, 20_000)).toBe(
      0,
    );
    expect(await store.consume([{ key: 'b', limit: 3 }], 60_000, 20_000)).toBe(
      40,
    );
    expect(await store.consume(entries, 60_000, 60_000)).toBe(0);
  });

  it('releases one hit per live key and resets keys', async () => {
    const store = new MemoryRateLimitStore();
    await store.consume([{ key: 'a', limit: 1 }], 60_000, 0);
    await store.release(['a', 'missing'], 0);
    expect(await store.consume([{ key: 'a', limit: 1 }], 60_000, 0)).toBe(0);
    await store.reset(['a']);
    expect(await store.consume([{ key: 'a', limit: 1 }], 60_000, 0)).toBe(0);
    expect(await store.consume([{ key: 'a', limit: 1 }], 60_000, 0)).toBe(60);
  });
});

function fakeClient(reply: (script: string) => unknown = () => 0) {
  return {
    eval: vi.fn(async (script: string) => reply(script)),
    del: vi.fn(async () => 1),
    close: vi.fn(async () => undefined),
  } satisfies RedisScriptClient;
}

const silentLogger = () => ({ log: vi.fn(), error: vi.fn() });

describe('RedisRateLimitStore', () => {
  it('sends one script per operation with prefixed keys, window and limits', async () => {
    const client = fakeClient((script) =>
      script.includes('PTTL') ? 899_001 : 0,
    );
    const store = new RedisRateLimitStore(
      client,
      'ratelimit:login:',
      silentLogger() as never,
    );

    expect(
      await store.consume(
        [
          { key: 'account:{ip}:user', limit: 5 },
          { key: 'ip:{ip}', limit: 20 },
        ],
        900_000,
      ),
    ).toBe(900);
    const [script, options] = client.eval.mock.calls[0] as unknown as [
      string,
      unknown,
    ];
    expect(script).toContain("redis.call('INCR', key)");
    expect(script).toContain("redis.call('PEXPIRE', key, ARGV[1])");
    expect(options).toEqual({
      keys: ['ratelimit:login:account:{ip}:user', 'ratelimit:login:ip:{ip}'],
      arguments: ['900000', '5', '20'],
    });

    await store.release(['ip:{ip}']);
    expect(client.eval.mock.calls[1]).toEqual([
      expect.stringContaining("redis.call('DECR', key)"),
      { keys: ['ratelimit:login:ip:{ip}'], arguments: [] },
    ]);
    await store.reset(['account:{ip}:user']);
    expect(client.del).toHaveBeenCalledWith([
      'ratelimit:login:account:{ip}:user',
    ]);
  });

  it('returns 0 when the script counted the hit', async () => {
    const store = new RedisRateLimitStore(
      fakeClient(() => 0),
      'p:',
      silentLogger() as never,
    );
    expect(await store.consume([{ key: 'k', limit: 1 }], 1000)).toBe(0);
  });

  it('falls back to counting in memory while Redis fails, logging once per outage', async () => {
    let down = true;
    const client = fakeClient(() => {
      if (down) throw new Error('connect ECONNREFUSED');
      return 0;
    });
    const logger = silentLogger();
    const store = new RedisRateLimitStore(client, 'p:', logger as never);
    const entries = [{ key: 'k', limit: 2 }];

    expect(await store.consume(entries, 60_000, 0)).toBe(0);
    expect(await store.consume(entries, 60_000, 0)).toBe(0);
    expect(await store.consume(entries, 60_000, 0)).toBe(60);
    await expect(store.release(['k'], 0)).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toContain('ECONNREFUSED');

    down = false;
    expect(await store.consume(entries, 60_000, 0)).toBe(0);
    expect(logger.log).toHaveBeenCalledTimes(1);
  });
});

describe('createRateLimitStore', () => {
  it('uses memory without REDIS_URL', () => {
    expect(createRateLimitStore(undefined, 'p:')).toBeInstanceOf(
      MemoryRateLimitStore,
    );
    expect(createRateLimitStore(' ', 'p:')).toBeInstanceOf(
      MemoryRateLimitStore,
    );
  });

  it('uses Redis with REDIS_URL and falls back to memory at once when it is unreachable', async () => {
    // Port 1 refuses connections; no offline queue, so the command fails instead of waiting for a reconnect.
    const store = createRateLimitStore('redis://127.0.0.1:1', 'p:');
    expect(store).toBeInstanceOf(RedisRateLimitStore);
    vi.spyOn(
      (store as unknown as { logger: { error: () => void } }).logger,
      'error',
    ).mockImplementation(() => undefined);
    const started = Date.now();
    expect(await store.consume([{ key: 'k', limit: 1 }], 60_000)).toBe(0);
    expect(await store.consume([{ key: 'k', limit: 1 }], 60_000)).toBe(60);
    expect(Date.now() - started).toBeLessThan(1500);
    await store.close();
  });
});
