import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

export const socialProviders = ['GOOGLE', 'KAKAO', 'NAVER'] as const;
export type SocialProvider = (typeof socialProviders)[number];

@Entity({ name: 'user_social_accounts' })
@Index('uq_user_social_accounts_provider_user', ['provider', 'providerUserId'], { unique: true })
@Index('idx_user_social_accounts_user_id', ['userId'])
@Check('chk_user_social_accounts_provider', "provider IN ('GOOGLE','KAKAO','NAVER')")
export class UserSocialAccount extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ name: 'user_id', type: 'int', unsigned: true })
  userId!: number;

  @Column({ type: 'varchar', length: 16 })
  provider!: SocialProvider;

  @Column({ name: 'provider_user_id', type: 'varchar', length: 191 })
  providerUserId!: string;
}
