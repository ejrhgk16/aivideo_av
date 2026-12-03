import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createRateLimitStore,
  type RateLimitStore,
} from '../common/http/rateLimitStore.js';

const defaults = {
  LOGIN_MAX_FAILURES: 5,
  LOGIN_IP_MAX_FAILURES: 20,
  LOGIN_FAILURE_WINDOW_SECONDS: 900,
} as const;

function readLimit(config: ConfigService, name: keyof typeof defaults): number {
  const raw = config.get<string>(name)?.trim();
  if (!raw) return defaults[name];
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`${name} must be a positive integer.`);
  return value;
}

/**
 * Counts failed password logins per (IP + loginId) and per IP in a fixed window from the first failure.
 * With `REDIS_URL` the counters are shared by every API instance; without it they live in this process
 * (see createRateLimitStore).
 */
@Injectable()
export class LoginAttemptLimiter implements OnModuleDestroy {
  private readonly maxFailures: number;
  private readonly ipMaxFailures: number;
  private readonly windowMs: number;
  private readonly store: RateLimitStore;

  constructor(config: ConfigService) {
    this.maxFailures = readLimit(config, 'LOGIN_MAX_FAILURES');
    this.ipMaxFailures = readLimit(config, 'LOGIN_IP_MAX_FAILURES');
    this.windowMs = readLimit(config, 'LOGIN_FAILURE_WINDOW_SECONDS') * 1000;
    this.store = createRateLimitStore(
      config.get<string>('REDIS_URL'),
      'ratelimit:login:',
    );
  }

  /**
   * Counts the attempt as a failure before the password is checked, so parallel guesses (also on other instances)
   * cannot all pass the limit while scrypt runs. Resolves 0 when counted; otherwise the seconds until this
   * IP + loginId may try again, and nothing is counted. Settle a counted attempt with recordSuccess or cancelAttempt.
   */
  reserveAttempt(
    ip: string,
    loginId: string,
    now = Date.now(),
  ): Promise<number> {
    return this.store.consume(
      [
        { key: accountKey(ip, loginId), limit: this.maxFailures },
        { key: ipKey(ip), limit: this.ipMaxFailures },
      ],
      this.windowMs,
      now,
    );
  }

  /** A successful login resets its (IP + loginId) counter and is not counted against the IP. */
  async recordSuccess(
    ip: string,
    loginId: string,
    now = Date.now(),
  ): Promise<void> {
    await this.store.reset([accountKey(ip, loginId)]);
    await this.store.release([ipKey(ip)], now);
  }

  /** For errors that are not a credential failure (for example the DB is down). */
  cancelAttempt(ip: string, loginId: string, now = Date.now()): Promise<void> {
    return this.store.release([accountKey(ip, loginId), ipKey(ip)], now);
  }

  onModuleDestroy(): Promise<void> {
    return this.store.close();
  }
}

// `{ip}` is a Redis hash tag: both keys of one attempt land in the same Cluster slot, so one script can touch them.
function accountKey(ip: string, loginId: string): string {
  return `account:{${ip}}:${loginId.trim().toLowerCase()}`;
}

function ipKey(ip: string): string {
  return `ip:{${ip}}`;
}
