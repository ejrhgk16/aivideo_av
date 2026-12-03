import { describe, expect, it } from 'vitest';
import { envFilePaths, isDevelopment, isLocalEnvironment, nodeEnv } from '../../../src/common/runtimeEnv.js';

describe('runtimeEnv', () => {
  it('treats an unset NODE_ENV as production-safe', () => {
    expect(nodeEnv({})).toBe('production');
    expect(isDevelopment({})).toBe(false);
    expect(isLocalEnvironment({})).toBe(false);
    expect(envFilePaths({})).toEqual(['.env.production', '.env']);
  });

  it('enables development-only behavior only for an explicit development value', () => {
    expect(isDevelopment({ NODE_ENV: 'development' })).toBe(true);
    expect(isLocalEnvironment({ NODE_ENV: 'development' })).toBe(true);
    expect(isDevelopment({ NODE_ENV: 'test' })).toBe(false);
    expect(isLocalEnvironment({ NODE_ENV: 'test' })).toBe(true);
    expect(envFilePaths({ NODE_ENV: 'development' })).toEqual(['.env.development', '.env']);
  });

  it('never treats production or unknown values as local', () => {
    for (const value of ['production', 'staging', 'Development', '']) {
      expect(isDevelopment({ NODE_ENV: value })).toBe(false);
      expect(isLocalEnvironment({ NODE_ENV: value })).toBe(false);
    }
    expect(nodeEnv({ NODE_ENV: 'staging' })).toBe('staging');
  });
});
