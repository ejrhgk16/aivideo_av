import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidTokenException } from '../../../src/common/error/error.customExceptions.js';
import { LoginController } from '../../../src/identity/loginController.js';

const origin = 'https://app.example.test';

function webLogout(logout: () => Promise<void>, cookie = 'auth.refreshToken=token-1') {
  const tokenService = { logout: vi.fn(logout) };
  const controller = new LoginController({} as never, tokenService as never, {} as never);
  const request = {
    headers: { cookie },
    get: (name: string) => ({ origin, 'x-auth-transport': 'cookie' } as Record<string, string>)[name.toLowerCase()],
  };
  const response = { setHeader: vi.fn(), clearCookie: vi.fn(), cookie: vi.fn() };
  return { run: () => controller.logout({}, request as never, response as never), response, tokenService };
}

describe('LoginController.logout (web cookie)', () => {
  beforeEach(() => vi.stubEnv('WEB_CORS_ORIGINS', origin));
  afterEach(() => vi.unstubAllEnvs());

  it('clears the cookie only after the server session is revoked', async () => {
    const { run, response, tokenService } = webLogout(async () => undefined);
    await run();
    expect(tokenService.logout).toHaveBeenCalledWith('token-1');
    expect(response.clearCookie).toHaveBeenCalledTimes(1);
  });

  it('keeps the cookie when revoking fails, so the session is not silently left alive', async () => {
    const { run, response } = webLogout(async () => { throw new Error('db down'); });
    await expect(run()).rejects.toThrow('db down');
    expect(response.clearCookie).not.toHaveBeenCalled();
  });

  it('still clears a cookie the server rejects as invalid', async () => {
    const { run, response } = webLogout(async () => { throw new InvalidTokenException(); });
    await expect(run()).rejects.toBeInstanceOf(InvalidTokenException);
    expect(response.clearCookie).toHaveBeenCalledTimes(1);
  });
});
