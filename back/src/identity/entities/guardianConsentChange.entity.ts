import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

/**
 * Append-only log of guardian consent status changes made by an operator: who, when, from what, to what, and on what
 * evidence. Written by the admin in the same transaction as the users row (back/README.md); back only owns the schema.
 */
@Entity({ name: 'guardian_consent_changes' })
@Index('idx_guardian_consent_changes_user_created', ['userId', 'createdAt'])
@Check(
  'chk_guardian_consent_changes_status',
  "previous_status IN ('NONE', 'PENDING', 'GRANTED') AND status IN ('NONE', 'PENDING', 'GRANTED')",
)
export class GuardianConsentChange extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ name: 'user_id', type: 'int', unsigned: true })
  userId!: number;

  @Column({ name: 'operator_user_id', type: 'int', unsigned: true })
  operatorUserId!: number;

  @Column({ name: 'previous_status', type: 'varchar', length: 16 })
  previousStatus!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: string;

  @Column({ name: 'evidence_note', type: 'varchar', length: 500 })
  evidenceNote!: string;
}
