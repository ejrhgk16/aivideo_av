import { parseTrustProxy } from './http/clientIp.js';

type Env = NodeJS.ProcessEnv;

/**
 * The only place that interprets NODE_ENV. Development-only behavior needs an explicit value;
 * an unset NODE_ENV is production so a forgotten variable never enables mocks or insecure defaults.
 * Unknown explicit values are returned as-is (callers such as the DB config reject them) and are
 * never treated as development or test.
 */
export function nodeEnv(env: Env = process.env): string {
  return env.NODE_ENV ?? 'production';
}

/** Only `NODE_ENV=development`: local mock providers, DB synchronize default, seed. */
export function isDevelopment(env: Env = process.env): boolean {
  return env.NODE_ENV === 'development';
}

/** `development` or `test`: localhost CORS/redirect defaults and non-Secure cookies over http. */
export function isLocalEnvironment(env: Env = process.env): boolean {
  return env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
}

/** Env files for the effective environment. The file content never selects the environment. */
export function envFilePaths(env: Env = process.env): string[] {
  return [`.env.${nodeEnv(env)}`, '.env'];
}

/**
 * Settings the HTTP server refuses to start without outside development/test (unset NODE_ENV included).
 * Called first in main.ts only, so CLIs (migrations, analytics:daily, content:publish-due, db:hash-passwords) do not
 * need them. TRUST_PROXY must be a hop count or proxy addresses: unset/`false`/`0` would make every client behind the
 * load balancer share one IP for the login, playback session and analytics limits.
 */
export function assertProductionConfig(env: Env = process.env): void {
  if (isLocalEnvironment(env)) return;
  if (!parseTrustProxy(env.TRUST_PROXY)) {
    throw new Error(
      `TRUST_PROXY is required when NODE_ENV is ${nodeEnv(env)} (checked when the HTTP server starts). `
      + 'Set the number of proxies in front of the API (for example 1 behind one load balancer) '
      + 'or the proxy addresses/subnets (for example 10.0.0.0/8 or loopback). '
      + 'Without it every client shares the proxy address for the IP limits.',
    );
  }
}
