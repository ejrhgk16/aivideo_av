import { JwtService } from '@nestjs/jwt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountUnavailableException,
  InvalidSocialStateException,
  SocialLoginFailedException,
  SocialProviderUnavailableException,
} from '../../../src/common/error/error.customExceptions.js';
import { Wallet } from '../../../src/economy/entities/index.js';
import { User, UserSocialAccount } from '../../../src/identity/entities/index.js';
import { SocialLoginService } from '../../../src/identity/socialLoginService.js';

const accessSecret = 'access-key-with-sufficient-development-entropy-0123456789';
const redirectUri = 'http://localhost:8081/auth/callback';
const linked = {
  id: '21', uuid: '00000020-0000-4000-8000-000000000001', displayName: 'kakao old', accountType: 'MEMBER',
  status: 'ACTIVE', onboardingCompletedAt: new Date('2026-11-01T00:00:00.000Z'),
};

function setup(lookups: Array<typeof linked | undefined> = [undefined], insertError?: unknown) {
  const jwt = new JwtService();
  const lookup = {
    innerJoin: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getRawOne: vi.fn(),
  };
  for (const row of lookups) lookup.getRawOne.mockResolvedValueOnce(row);
  const userRepo = { create: vi.fn((value) => value), save: vi.fn(async (value) => ({ ...value, id: 31 })) };
  const accountRepo = {
    createQueryBuilder: vi.fn().mockReturnValue(lookup),
    create: vi.fn((value) => value),
    insert: insertError ? vi.fn().mockRejectedValue(insertError) : vi.fn().mockResolvedValue(undefined),
  };
  const walletRepo = { create: vi.fn((value) => value), insert: vi.fn(), findOneBy: vi.fn().mockResolvedValue({ availablePoints: 5 }) };
  const repositories = new Map<unknown, unknown>([[User, userRepo], [UserSocialAccount, accountRepo], [Wallet, walletRepo]]);
  const manager = { getRepository: vi.fn((entity) => repositories.get(entity)) };
  const dataSource = {
    getRepository: vi.fn((entity) => repositories.get(entity)),
    transaction: vi.fn(async (operation) => operation(manager)),
  };
  const tokenService = {
    generateTokens: vi.fn().mockResolvedValue({ accessToken: 'access', refreshToken: 'refresh', refreshExpiresAt: new Date() }),
    saveRefreshToken: vi.fn(),
  };
  const config = { get: () => accessSecret };
  const service = new SocialLoginService(jwt, config as never, dataSource as never, tokenService as never);
  return { service, jwt, lookup, userRepo, accountRepo, walletRepo, tokenService };
}

describe('SocialLoginService', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    for (const key of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'KAKAO_REST_API_KEY', 'NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET']) {
      vi.stubEnv(key, '');
    }
  });
  afterEach(() => vi.unstubAllEnvs());

  it('signs a short-lived state bound to the provider and redirect URI', async () => {
    const { service, jwt } = setup();
    const { authorizeUrl, state } = await service.authorize('kakao', { redirectUri, codeChallenge: null }, 'http://localhost:3000');

    expect(new URL(authorizeUrl).searchParams.get('state')).toBe(state);
    const claims = jwt.verify(state, { secret: accessSecret });
    expect(claims).toMatchObject({ tokenType: 'social_state', provider: 'kakao', redirectUri });
    expect(claims.exp - claims.iat).toBe(600);
    await expect(service.verifyState('kakao', state, redirectUri)).resolves.toBeUndefined();
    await expect(service.verifyState('naver', state, redirectUri)).rejects.toBeInstanceOf(InvalidSocialStateException);
    await expect(service.verifyState('kakao', state, 'http://localhost:3000/auth/social/callback'))
      .rejects.toBeInstanceOf(InvalidSocialStateException);
    await expect(service.verifyState('kakao', 'forged', redirectUri)).rejects.toBeInstanceOf(InvalidSocialStateException);
  });

  it('rejects access tokens and expired states as social state', async () => {
    const { service, jwt } = setup();
    const access = await jwt.signAsync({ sub: linked.uuid, tokenType: 'access', provider: 'kakao', redirectUri }, { secret: accessSecret });
    await expect(service.verifyState('kakao', access, redirectUri)).rejects.toBeInstanceOf(InvalidSocialStateException);
    const expired = await jwt.signAsync(
      { tokenType: 'social_state', provider: 'kakao', redirectUri, exp: Math.floor(Date.now() / 1000) - 1 },
      { secret: accessSecret },
    );
    await expect(service.verifyState('kakao', expired, redirectUri)).rejects.toBeInstanceOf(InvalidSocialStateException);
  });

  it('creates a MEMBER with a social account and empty wallet on first login', async () => {
    const { service, userRepo, accountRepo, walletRepo, tokenService } = setup();
    const { state } = await service.authorize('google', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    const session = await service.login('google', { code: 'mock.tester1', state, redirectUri, codeVerifier: null });

    expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      accountType: 'MEMBER', status: 'ACTIVE', displayName: 'google tester1', loginId: null, onboardingCompletedAt: null,
    }));
    expect(accountRepo.insert).toHaveBeenCalledWith({ userId: 31, provider: 'GOOGLE', providerUserId: 'mock:tester1' });
    expect(walletRepo.insert).toHaveBeenCalledWith({ userId: 31, availablePoints: 0 });
    expect(tokenService.saveRefreshToken).toHaveBeenCalledWith(31, 'refresh', expect.any(Date));
    expect(session).toMatchObject({ accountType: 'MEMBER', accessToken: 'access', refreshToken: 'refresh', expiresIn: 900, onboardingRequired: true });
  });

  it('logs an existing linked user in without creating rows', async () => {
    const { service, userRepo, tokenService } = setup([linked]);
    const { state } = await service.authorize('kakao', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    const session = await service.login('kakao', { code: 'mock.tester1', state, redirectUri, codeVerifier: null });

    expect(userRepo.save).not.toHaveBeenCalled();
    expect(tokenService.saveRefreshToken).toHaveBeenCalledWith(21, 'refresh', expect.any(Date));
    expect(session).toMatchObject({ uuid: linked.uuid, availablePoints: 5, onboardingRequired: false });
  });

  it.each(['SUSPENDED', 'WITHDRAWN'])('refuses %s users without issuing tokens', async (status) => {
    const { service, tokenService } = setup([{ ...linked, status }]);
    const { state } = await service.authorize('kakao', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    await expect(service.login('kakao', { code: 'mock.tester1', state, redirectUri, codeVerifier: null }))
      .rejects.toBeInstanceOf(AccountUnavailableException);
    expect(tokenService.generateTokens).not.toHaveBeenCalled();
  });

  it('uses the concurrently created account when the unique index rejects a second insert', async () => {
    const { service } = setup([undefined, linked], { code: 'ER_DUP_ENTRY' });
    const { state } = await service.authorize('kakao', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    await expect(service.login('kakao', { code: 'mock.tester1', state, redirectUri, codeVerifier: null }))
      .resolves.toMatchObject({ uuid: linked.uuid });
  });

  it('checks state before calling the provider', async () => {
    const { service, lookup } = setup();
    await expect(service.login('naver', { code: 'mock.tester1', state: 'forged', redirectUri, codeVerifier: null }))
      .rejects.toBeInstanceOf(InvalidSocialStateException);
    const { state } = await service.authorize('naver', { redirectUri, codeChallenge: null }, 'http://localhost:3000');
    await expect(service.login('naver', { code: 'real-code', state, redirectUri, codeVerifier: null }))
      .rejects.toBeInstanceOf(SocialLoginFailedException);
    expect(lookup.getRawOne).not.toHaveBeenCalled();
  });

  it('is unavailable outside development when keys are missing', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { service } = setup();
    await expect(service.authorize('google', { redirectUri, codeChallenge: null }, 'http://api'))
      .rejects.toBeInstanceOf(SocialProviderUnavailableException);
  });
});
