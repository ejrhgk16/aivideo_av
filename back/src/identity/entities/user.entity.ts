import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

@Entity({ name: 'users' })
@Index('idx_users_production_company_id', ['productionCompanyId'])
@Index('uq_users_login_id', ['loginId'], { unique: true })
@Check("account_type IN ('GUEST', 'MEMBER', 'OPERATOR', 'PARTNER')")
@Check("status IN ('ACTIVE', 'SUSPENDED', 'WITHDRAWN')")
@Check('chk_users_guardian_consent_status', "guardian_consent_status IN ('NONE', 'PENDING', 'GRANTED')")
export class User extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ type: 'char', length: 36, unique: true })
  uuid!: string;

  @Column({ name: 'login_id', type: 'varchar', length: 100, nullable: true })
  loginId!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  password!: string | null;

  @Column({ name: 'account_type', type: 'varchar', length: 16 })
  accountType!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 50, nullable: true })
  displayName!: string | null;

  @Column({
    name: 'production_company_id',
    type: 'int',
    unsigned: true,
    nullable: true,
  })
  productionCompanyId!: string | null;

  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate!: string | null;

  @Column({ name: 'onboarding_completed_at', type: 'datetime', precision: 3, nullable: true })
  onboardingCompletedAt!: Date | null;

  /** 만 14세 미만의 보호자 동의 상태. GRANTED 는 운영자(검증 절차)만 기록한다. */
  @Column({ name: 'guardian_consent_status', type: 'varchar', length: 16, default: 'NONE' })
  guardianConsentStatus!: string;

  @Column({ name: 'guardian_consent_updated_at', type: 'datetime', precision: 3, nullable: true })
  guardianConsentUpdatedAt!: Date | null;
}
