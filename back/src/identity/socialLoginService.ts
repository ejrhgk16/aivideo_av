import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { Wallet } from '../economy/entities/index.js';
import {
  AccountUnavailableException,
  InvalidSocialStateException,
  SocialProviderUnavailableException,
} from '../common/error/error.customExceptions.js';
import { User, UserSocialAccount } from './entities/index.js';
import type { SocialSessionResponse } from './identityResponses.js';
import {
  buildAuthorizeUrl,
  fetchSocialProfile,
  providerColumnValue,
  providerMode,
  type SocialProfile,
  type SocialProviderKey,
} from './socialProviders.js';
import { TokenService } from './tokenService.js';

const stateLifetime = 600;

export type SocialAuthorizeInput = { redirectUri: string; codeChallenge: string | null };
export type SocialLoginInput = { code: string; state: string; redirectUri: string; codeVerifier: string | null };

type StateClaims = { tokenType?: unknown; provider?: unknown; redirectUri?: unknown };
type LinkedUser = {
  id: number;
  uuid: string;
  displayName: string | null;
  accountType: string;
  status: string;
  onboardingCompletedAt: Date | null;
};

function isDuplicateEntry(error: unknown): boolean {
  const candidate = error as { code?: unknown; driverError?: { code?: unknown } } | null;
  return candidate?.code === 'ER_DUP_ENTRY' || candidate?.driverError?.code === 'ER_DUP_ENTRY';
}

@Injectable()
export class SocialLoginService {
  private readonly stateSecret: string;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly tokenService: TokenService,
  ) {
    // IdentityModule already requires a non-empty access secret; state tokens carry their own tokenType.
    this.stateSecret = config.get<string>('JWT_ACCESS_SECRET')?.trim() ?? '';
  }

  assertAvailable(provider: SocialProviderKey): void {
    if (providerMode(provider) === 'unavailable') throw new SocialProviderUnavailableException();
  }

  async authorize(
    provider: SocialProviderKey,
    input: SocialAuthorizeInput,
    apiOrigin: string,
  ): Promise<{ authorizeUrl: string; state: string }> {
    this.assertAvailable(provider);
    const state = await this.jwt.signAsync(
      { tokenType: 'social_state', provider, redirectUri: input.redirectUri, nonce: randomUUID() },
      { secret: this.stateSecret, algorithm: 'HS256', expiresIn: stateLifetime },
    );
    return { authorizeUrl: buildAuthorizeUrl(provider, { ...input, state }, apiOrigin), state };
  }

  async verifyState(provider: SocialProviderKey, state: string, redirectUri: string): Promise<void> {
    let claims: StateClaims;
    try {
      claims = await this.jwt.verifyAsync<StateClaims>(state, { secret: this.stateSecret, algorithms: ['HS256'] });
    } catch {
      throw new InvalidSocialStateException();
    }
    if (claims.tokenType !== 'social_state' || claims.provider !== provider || claims.redirectUri !== redirectUri) {
      throw new InvalidSocialStateException();
    }
  }

  async login(provider: SocialProviderKey, input: SocialLoginInput): Promise<SocialSessionResponse> {
    this.assertAvailable(provider);
    await this.verifyState(provider, input.state, input.redirectUri);
    const profile = await fetchSocialProfile(provider, input);
    const user = await this.findOrCreateUser(provider, profile);
    if (user.status !== 'ACTIVE') throw new AccountUnavailableException();

    const tokens = await this.tokenService.generateTokens(user.uuid);
    await this.tokenService.saveRefreshToken(user.id, tokens.refreshToken, tokens.refreshExpiresAt);
    const wallet = await this.dataSource.getRepository(Wallet).findOneBy({ userId: user.id });
    return {
      uuid: user.uuid,
      displayName: user.displayName,
      accountType: user.accountType,
      availablePoints: wallet?.availablePoints ?? 0,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: 900,
      onboardingRequired: user.onboardingCompletedAt === null,
    };
  }

  private async findOrCreateUser(provider: SocialProviderKey, profile: SocialProfile): Promise<LinkedUser> {
    const existing = await this.findLinkedUser(provider, profile.providerUserId);
    if (existing) return existing;
    try {
      return await this.createUser(provider, profile);
    } catch (error) {
      // A concurrent first login for the same provider account won the unique index; use its user.
      if (!isDuplicateEntry(error)) throw error;
      const winner = await this.findLinkedUser(provider, profile.providerUserId);
      if (!winner) throw error;
      return winner;
    }
  }

  private findLinkedUser(provider: SocialProviderKey, providerUserId: string): Promise<LinkedUser | undefined> {
    return this.dataSource.getRepository(UserSocialAccount)
      .createQueryBuilder('account')
      .innerJoin(User, 'user', 'user.id = account.userId')
      .select('user.id', 'id')
      .addSelect('user.uuid', 'uuid')
      .addSelect('user.displayName', 'displayName')
      .addSelect('user.accountType', 'accountType')
      .addSelect('user.status', 'status')
      .addSelect('user.onboardingCompletedAt', 'onboardingCompletedAt')
      .where('account.provider = :provider', { provider: providerColumnValue[provider] })
      .andWhere('account.providerUserId = :providerUserId', { providerUserId })
      .getRawOne<LinkedUser>()
      .then((row) => row && { ...row, id: Number(row.id) });
  }

  private createUser(provider: SocialProviderKey, profile: SocialProfile): Promise<LinkedUser> {
    return this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const user = await users.save(users.create({
        uuid: randomUUID(),
        loginId: null,
        password: null,
        accountType: 'MEMBER',
        status: 'ACTIVE',
        displayName: profile.nickname,
        productionCompanyId: null,
        birthDate: null,
        onboardingCompletedAt: null,
      }));
      const accounts = manager.getRepository(UserSocialAccount);
      await accounts.insert(accounts.create({
        userId: user.id,
        provider: providerColumnValue[provider],
        providerUserId: profile.providerUserId,
      }));
      const wallets = manager.getRepository(Wallet);
      await wallets.insert(wallets.create({ userId: user.id, availablePoints: 0 }));
      return {
        id: user.id,
        uuid: user.uuid,
        displayName: user.displayName,
        accountType: user.accountType,
        status: user.status,
        onboardingCompletedAt: null,
      };
    });
  }
}
