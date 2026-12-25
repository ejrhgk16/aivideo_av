type Window = { failures: number; resetAt: number };

export type LoginLimits = { maxFailures: number; ipMaxFailures: number; windowMs: number };

/** Same names and defaults as the backend login limit (back/src/identity/loginAttemptLimiter.ts). */
const defaults = {
  LOGIN_MAX_FAILURES: 5,
  LOGIN_IP_MAX_FAILURES: 20,
  LOGIN_FAILURE_WINDOW_SECONDS: 900,
} as const;

function readLimit(env: Record<string, string | undefined>, name: keyof typeof defaults): number {
  const raw = env[name]?.trim();
  if (!raw) return defaults[name];
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
  return value;
}

export function readLoginLimits(env: Record<string, string | undefined> = process.env): LoginLimits {
  return {
    maxFailures: readLimit(env, "LOGIN_MAX_FAILURES"),
    ipMaxFailures: readLimit(env, "LOGIN_IP_MAX_FAILURES"),
    windowMs: readLimit(env, "LOGIN_FAILURE_WINDOW_SECONDS") * 1000,
  };
}

/**
 * Counts failed operator logins per (IP + loginId) and per IP in a fixed window from the first failure.
 * State lives in this process only; several admin instances need a shared store (for example Redis).
 */
export class LoginAttemptLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(private readonly limits: LoginLimits) {}

  /**
   * Counts the attempt as a failure before the password is checked, so parallel guesses cannot all pass the limit
   * while scrypt runs. Returns 0 when counted; otherwise the seconds until this IP + loginId may try again, and
   * nothing is counted. Settle a counted attempt with recordSuccess or cancelAttempt. Same rule as the backend.
   */
  reserveAttempt(ip: string, loginId: string, now = Date.now()): number {
    if (this.windows.size > 10_000) this.removeExpired(now);
    const keys = [accountKey(ip, loginId), ipKey(ip)];
    const blockedUntil = Math.max(
      this.blockedUntil(keys[0], this.limits.maxFailures, now),
      this.blockedUntil(keys[1], this.limits.ipMaxFailures, now),
    );
    if (blockedUntil > now) return Math.ceil((blockedUntil - now) / 1000);
    for (const key of keys) {
      const window = this.windows.get(key);
      if (window && window.resetAt > now) window.failures += 1;
      else this.windows.set(key, { failures: 1, resetAt: now + this.limits.windowMs });
    }
    return 0;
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

let shared: LoginAttemptLimiter | undefined;

/** The process-wide limiter, created on first use so a bad limit setting fails the first login. */
export function loginAttempts(): LoginAttemptLimiter {
  return (shared ??= new LoginAttemptLimiter(readLoginLimits()));
}
