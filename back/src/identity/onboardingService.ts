import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  InvalidTokenException,
  OnboardingAlreadyCompletedException,
} from '../common/error/error.customExceptions.js';
import { User, UserTermsAgreement, type TermsType } from './entities/index.js';
import type { OnboardingResponse } from './identityResponses.js';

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
      return { birthDate: input.birthDate, onboardingCompletedAt: now.toISOString() };
    });
  }
}
