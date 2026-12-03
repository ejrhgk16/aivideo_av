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
