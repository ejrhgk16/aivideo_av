import { describe, expect, it } from 'vitest';
import { LoginAttemptLimiter } from '../../../src/identity/loginAttemptLimiter.js';

const createLimiter = (env: Record<string, string> = {}) =>
  new LoginAttemptLimiter({ get: (name: string) => env[name] } as never);

async function fail(
  limiter: LoginAttemptLimiter,
  ip: string,
  loginId: string,
  times: number,
  now: number,
) {
  for (let attempt = 0; attempt < times; attempt += 1)
    expect(await limiter.reserveAttempt(ip, loginId, now)).toBe(0);
}

describe('LoginAttemptLimiter', () => {
  it('blocks an IP + loginId after five failures until the 15 minute window ends', async () => {
    const limiter = createLimiter();
    await fail(limiter, '10.0.0.1', 'user', 4, 0);
    await fail(limiter, '10.0.0.1', 'user', 1, 1000);

    expect(await limiter.reserveAttempt('10.0.0.1', 'USER ', 1000)).toBe(899);
    expect(await limiter.reserveAttempt('10.0.0.1', 'user', 899_999)).toBe(1);
    expect(await limiter.reserveAttempt('10.0.0.2', 'user', 1000)).toBe(0);
    expect(await limiter.reserveAttempt('10.0.0.1', 'other', 1000)).toBe(0);
    expect(await limiter.reserveAttempt('10.0.0.1', 'user', 900_000)).toBe(0);
  });

  it('does not count a refused attempt', async () => {
    const limiter = createLimiter({ LOGIN_IP_MAX_FAILURES: '6' });
    await fail(limiter, '10.0.0.1', 'user', 5, 0);
    for (let attempt = 0; attempt < 3; attempt += 1)
      expect(await limiter.reserveAttempt('10.0.0.1', 'user', 0)).toBe(900);
    expect(await limiter.reserveAttempt('10.0.0.1', 'other', 0)).toBe(0);
  });

  it('blocks every loginId from an IP after twenty failures across accounts', async () => {
    const limiter = createLimiter();
    for (let index = 0; index < 20; index += 1)
      await fail(limiter, '10.0.0.1', `user-${index}`, 1, 0);

    expect(await limiter.reserveAttempt('10.0.0.1', 'fresh-user', 0)).toBe(900);
    expect(await limiter.reserveAttempt('10.0.0.9', 'fresh-user', 0)).toBe(0);
  });

  it('blocks a loginId after twenty failures spread over many IPs', async () => {
    const limiter = createLimiter();
    for (let index = 0; index < 20; index += 1)
      await fail(limiter, `10.0.1.${index}`, 'victim', 1, 0);

    expect(await limiter.reserveAttempt('10.0.2.1', 'Victim ', 0)).toBe(900);
    expect(await limiter.reserveAttempt('10.0.2.1', 'someone-else', 0)).toBe(0);
    expect(await limiter.reserveAttempt('10.0.2.1', 'victim', 900_000)).toBe(0);
  });

  it('does not count an attempt the IP limit refused against the loginId', async () => {
    const limiter = createLimiter({ LOGIN_ACCOUNT_MAX_FAILURES: '6' });
    await fail(limiter, '10.0.0.1', 'user', 5, 0);
    for (let attempt = 0; attempt < 3; attempt += 1)
      expect(await limiter.reserveAttempt('10.0.0.1', 'user', 0)).toBe(900);
    // 5 counted failures, so one more from another IP is still allowed and the next is refused.
    expect(await limiter.reserveAttempt('10.0.0.2', 'user', 0)).toBe(0);
    expect(await limiter.reserveAttempt('10.0.0.3', 'user', 0)).toBe(900);
  });

  it('clears the account counter and does not count a successful attempt against the IP', async () => {
    const limiter = createLimiter({ LOGIN_IP_MAX_FAILURES: '10' });
    await fail(limiter, '10.0.0.1', 'user', 4, 0);
    expect(await limiter.reserveAttempt('10.0.0.1', 'user', 0)).toBe(0);
    await limiter.recordSuccess('10.0.0.1', 'user', 0);

    await fail(limiter, '10.0.0.1', 'user', 5, 0);
    expect(await limiter.reserveAttempt('10.0.0.1', 'user', 0)).toBe(900);
    // 4 + 5 failures; the success is not one of them, so the IP still has one attempt left.
    expect(await limiter.reserveAttempt('10.0.0.1', 'other', 0)).toBe(0);
  });

  it('gives a cancelled attempt back to both counters', async () => {
    const limiter = createLimiter({
      LOGIN_MAX_FAILURES: '2',
      LOGIN_IP_MAX_FAILURES: '2',
    });
    await fail(limiter, 'ip', 'user', 2, 0);
    await limiter.cancelAttempt('ip', 'user', 0);
    expect(await limiter.reserveAttempt('ip', 'other', 0)).toBe(0);
    expect(await limiter.reserveAttempt('ip', 'user', 0)).toBe(900);
  });

  it('reads limits from the environment and rejects invalid values', async () => {
    const limiter = createLimiter({
      LOGIN_MAX_FAILURES: '2',
      LOGIN_FAILURE_WINDOW_SECONDS: '60',
    });
    await fail(limiter, 'ip', 'user', 2, 0);
    expect(await limiter.reserveAttempt('ip', 'user', 0)).toBe(60);

    expect(() => createLimiter({ LOGIN_MAX_FAILURES: '0' })).toThrow(
      'LOGIN_MAX_FAILURES',
    );
    expect(() => createLimiter({ LOGIN_IP_MAX_FAILURES: 'many' })).toThrow(
      'LOGIN_IP_MAX_FAILURES',
    );
  });
});
