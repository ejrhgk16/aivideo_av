import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type Window = { failures: number; resetAt: number };

const defaults = {
  LOGIN_MAX_FAILURES: 5,
  LOGIN_IP_MAX_FAILURES: 20,
  LOGIN_FAILURE_WINDOW_SECONDS: 900,
} as const;

function readLimit(config: ConfigService, name: keyof typeof defaults): number {
  const raw = config.get<string>(name)?.trim();
  if (!raw) return defaults[name];
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
  return value;
}

/**
 * Counts failed password logins per (IP + loginId) and per IP in a fixed window from the first failure.
 * State lives in this process only; several API instances need a shared store (for example Redis).
 */
@Injectable()
export class LoginAttemptLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly maxFailures: number;
  private readonly ipMaxFailures: number;
  private readonly windowMs: number;

  constructor(config: ConfigService) {
    this.maxFailures = readLimit(config, 'LOGIN_MAX_FAILURES');
    this.ipMaxFailures = readLimit(config, 'LOGIN_IP_MAX_FAILURES');
    this.windowMs = readLimit(config, 'LOGIN_FAILURE_WINDOW_SECONDS') * 1000;
  }

  /** Seconds until this IP + loginId may try again; 0 when the attempt is allowed. */
  retryAfterSeconds(ip: string, loginId: string, now = Date.now()): number {
    const blockedUntil = Math.max(
      this.blockedUntil(accountKey(ip, loginId), this.maxFailures, now),
      this.blockedUntil(ipKey(ip), this.ipMaxFailures, now),
    );
    return blockedUntil > now ? Math.ceil((blockedUntil - now) / 1000) : 0;
  }

  /**
   * Counts the attempt as a failure before the password is checked, so parallel guesses
   * cannot all pass the limit while scrypt runs. Settle it with recordSuccess or cancelAttempt.
   */
  recordAttempt(ip: string, loginId: string, now = Date.now()): void {
    if (this.windows.size > 10_000) this.removeExpired(now);
    for (const key of [accountKey(ip, loginId), ipKey(ip)]) {
      const window = this.windows.get(key);
      if (window && window.resetAt > now) window.failures += 1;
      else this.windows.set(key, { failures: 1, resetAt: now + this.windowMs });
    }
  }

  /** A successful login resets its (IP + loginId) counter and is not counted against the IP. */
  recordSuccess(ip: string, loginId: string): void {
    this.windows.delete(accountKey(ip, loginId));
    this.uncount(ipKey(ip));
  }

  /** For errors that are not a credential failure (for example the DB is down). */
  cancelAttempt(ip: string, loginId: string): void {
    this.uncount(accountKey(ip, loginId));
    this.uncount(ipKey(ip));
  }

  private uncount(key: string): void {
    const window = this.windows.get(key);
    if (window && window.failures > 0) window.failures -= 1;
  }

  private blockedUntil(key: string, limit: number, now: number): number {
    const window = this.windows.get(key);
    if (!window || window.resetAt <= now) return 0;
    return window.failures >= limit ? window.resetAt : 0;
  }

  private removeExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}

function accountKey(ip: string, loginId: string): string {
  return `account:${ip}:${loginId.trim().toLowerCase()}`;
}

function ipKey(ip: string): string {
  return `ip:${ip}`;
}
