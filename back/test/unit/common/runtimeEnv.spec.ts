import { describe, expect, it } from 'vitest';
import {
  assertProductionConfig, envFilePaths, isDevelopment, isLocalEnvironment, nodeEnv,
} from '../../../src/common/runtimeEnv.js';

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

  it('requires a TRUST_PROXY hop count or proxy list outside development and test', () => {
    for (const env of [{}, { NODE_ENV: 'production' }, { NODE_ENV: 'staging' }]) {
      for (const TRUST_PROXY of [undefined, '', ' ', 'false', '0']) {
        expect(() => assertProductionConfig({ ...env, TRUST_PROXY })).toThrow(
          /TRUST_PROXY is required when NODE_ENV is (production|staging) \(checked when the HTTP server starts\)/,
        );
      }
      expect(() => assertProductionConfig({ ...env, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY=true/);
      for (const TRUST_PROXY of ['1', '2', 'loopback', '10.0.0.0/8, 192.0.2.1']) {
        expect(() => assertProductionConfig({ ...env, TRUST_PROXY })).not.toThrow();
      }
    }
    for (const NODE_ENV of ['development', 'test']) expect(() => assertProductionConfig({ NODE_ENV })).not.toThrow();
  });
});
