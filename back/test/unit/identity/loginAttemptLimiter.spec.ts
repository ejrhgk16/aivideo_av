import { describe, expect, it } from 'vitest';
import { LoginAttemptLimiter } from '../../../src/identity/loginAttemptLimiter.js';

const createLimiter = (env: Record<string, string> = {}) =>
  new LoginAttemptLimiter({ get: (name: string) => env[name] } as never);

function fail(limiter: LoginAttemptLimiter, ip: string, loginId: string, times: number, now: number) {
  for (let attempt = 0; attempt < times; attempt += 1) limiter.recordAttempt(ip, loginId, now);
}

describe('LoginAttemptLimiter', () => {
  it('blocks an IP + loginId after five failures until the 15 minute window ends', () => {
    const limiter = createLimiter();
    fail(limiter, '10.0.0.1', 'user', 4, 0);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 1000)).toBe(0);

    limiter.recordAttempt('10.0.0.1', 'user', 1000);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'USER ', 1000)).toBe(899);
    expect(limiter.retryAfterSeconds('10.0.0.2', 'user', 1000)).toBe(0);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'other', 1000)).toBe(0);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 899_999)).toBe(1);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 900_000)).toBe(0);

    limiter.recordAttempt('10.0.0.1', 'user', 900_000);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 900_000)).toBe(0);
  });

  it('blocks every loginId from an IP after twenty failures across accounts', () => {
    const limiter = createLimiter();
    for (let index = 0; index < 20; index += 1) limiter.recordAttempt('10.0.0.1', `user-${index}`, 0);

    expect(limiter.retryAfterSeconds('10.0.0.1', 'fresh-user', 0)).toBe(900);
    expect(limiter.retryAfterSeconds('10.0.0.9', 'fresh-user', 0)).toBe(0);
  });

  it('clears the account counter and does not count a successful attempt against the IP', () => {
    const limiter = createLimiter({ LOGIN_IP_MAX_FAILURES: '9' });
    fail(limiter, '10.0.0.1', 'user', 4, 0);
    limiter.recordAttempt('10.0.0.1', 'user', 0);
    limiter.recordSuccess('10.0.0.1', 'user');

    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 0)).toBe(0);
    fail(limiter, '10.0.0.1', 'user', 4, 0);
    expect(limiter.retryAfterSeconds('10.0.0.1', 'user', 0)).toBe(0);
  });

  it('reads limits from the environment and rejects invalid values', () => {
    const limiter = createLimiter({ LOGIN_MAX_FAILURES: '2', LOGIN_FAILURE_WINDOW_SECONDS: '60' });
    fail(limiter, 'ip', 'user', 2, 0);
    expect(limiter.retryAfterSeconds('ip', 'user', 0)).toBe(60);

    expect(() => createLimiter({ LOGIN_MAX_FAILURES: '0' })).toThrow('LOGIN_MAX_FAILURES');
    expect(() => createLimiter({ LOGIN_IP_MAX_FAILURES: 'many' })).toThrow('LOGIN_IP_MAX_FAILURES');
  });
});
