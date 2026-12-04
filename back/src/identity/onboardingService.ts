import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  InvalidTokenException,
  OnboardingAlreadyCompletedException,
  OnboardingRequiredException,
} from '../common/error/error.customExceptions.js';
import { User, UserTermsAgreement, type TermsType } from './entities/index.js';
import { guardianConsentView, isUnderConsentAge } from './guardianConsent.js';
import type { GuardianConsentResponse, MeResponse, OnboardingResponse } from './identityResponses.js';

/** Versions of the required documents the app currently shows. Bump together with the front copy. */
export const REQUIRED_TERMS_VERSIONS: Record<TermsType, string> = {
  TERMS: '2026-12-01',
  PRIVACY: '2026-12-01',
};

export type OnboardingInput = { birthDate: string };

@Injectable()
export class OnboardingService {
  constructor(private readonly dataSource: DataSource) {}

  complete(userUuid: string, input: OnboardingInput): Promise<OnboardingResponse> {
    return this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const user = await users.createQueryBuilder('user')
        .where('user.uuid = :uuid', { uuid: userUuid })
        .andWhere('user.status = :status', { status: 'ACTIVE' })
        .setLock('pessimistic_write')
        .getOne();
      if (!user) throw new InvalidTokenException();
      if (user.onboardingCompletedAt !== null) throw new OnboardingAlreadyCompletedException();

      const now = new Date();
      const agreements = manager.getRepository(UserTermsAgreement);
      await agreements.insert(Object.entries(REQUIRED_TERMS_VERSIONS).map(([termsType, termsVersion]) =>
        agreements.create({ userId: user.id, termsType: termsType as TermsType, termsVersion, agreedAt: now })));
      await users.createQueryBuilder()
        .update(User)
        .set({ birthDate: input.birthDate, onboardingCompletedAt: now, updatedAt: now })
        .where('id = :id', { id: user.id })
        .execute();
      return {
        birthDate: input.birthDate,
        onboardingCompletedAt: now.toISOString(),
        guardianConsent: guardianConsentView(
          { ...user, birthDate: input.birthDate, onboardingCompletedAt: now },
          now,
        ),
      };
    });
  }

  async me(userUuid: string, now = new Date()): Promise<MeResponse> {
    const user = await this.dataSource.getRepository(User).createQueryBuilder('user')
      .where('user.uuid = :uuid', { uuid: userUuid })
      .andWhere('user.status = :status', { status: 'ACTIVE' })
      .getOne();
    if (!user) throw new InvalidTokenException();
    return {
      uuid: user.uuid,
      displayName: user.displayName,
      accountType: user.accountType,
      birthDate: user.birthDate,
      onboardingRequired: user.onboardingCompletedAt === null,
      guardianConsent: guardianConsentView(user, now),
    };
  }

  /**
   * The user (or the app on their behalf) asks for guardian consent: NONE -> PENDING.
   * GRANTED is never set here; it is recorded by the verification step (operator) once a guardian is confirmed.
   * Repeating the request, or calling it after GRANTED, returns the current state unchanged.
   */
  requestGuardianConsent(userUuid: string, now = new Date()): Promise<GuardianConsentResponse> {
    return this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const user = await users.createQueryBuilder('user')
        .where('user.uuid = :uuid', { uuid: userUuid })
        .andWhere('user.status = :status', { status: 'ACTIVE' })
        .setLock('pessimistic_write')
        .getOne();
      if (!user) throw new InvalidTokenException();
      if (user.onboardingCompletedAt === null) throw new OnboardingRequiredException();
      if (!isUnderConsentAge(user.birthDate, now) || user.guardianConsentStatus !== 'NONE') {
        return guardianConsentView(user, now);
      }
      await users.createQueryBuilder()
        .update(User)
        .set({ guardianConsentStatus: 'PENDING', guardianConsentUpdatedAt: now, updatedAt: now })
        .where('id = :id', { id: user.id })
        .execute();
      return guardianConsentView({ ...user, guardianConsentStatus: 'PENDING' }, now);
    });
  }
}
