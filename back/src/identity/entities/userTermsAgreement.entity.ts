import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

export const termsTypes = ['TERMS', 'PRIVACY'] as const;
export type TermsType = (typeof termsTypes)[number];

@Entity({ name: 'user_terms_agreements' })
@Index('uq_user_terms_agreements_user_type_version', ['userId', 'termsType', 'termsVersion'], { unique: true })
@Check('chk_user_terms_agreements_terms_type', "terms_type IN ('TERMS','PRIVACY')")
export class UserTermsAgreement extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ name: 'user_id', type: 'int', unsigned: true })
  userId!: number;

  @Column({ name: 'terms_type', type: 'varchar', length: 16 })
  termsType!: TermsType;

  @Column({ name: 'terms_version', type: 'varchar', length: 32 })
  termsVersion!: string;

  @Column({ name: 'agreed_at', type: 'datetime', precision: 3 })
  agreedAt!: Date;
}
