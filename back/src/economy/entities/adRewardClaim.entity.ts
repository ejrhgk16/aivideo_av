import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

@Entity({ name: 'ad_reward_claims' })
@Index('idx_ad_reward_claims_user_offer_date_status', [
  'userId',
  'adRewardOfferId',
  'rewardDateKst',
  'status',
])
@Check(
  'chk_ad_reward_claims_status',
  "status IN ('STARTED','COMPLETED','ABANDONED','REJECTED')",
)
export class AdRewardClaim extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ type: 'char', length: 36, unique: true })
  uuid!: string;

  @Column({ name: 'user_id', type: 'int', unsigned: true })
  userId!: number;

  @Column({ name: 'ad_reward_offer_id', type: 'int', unsigned: true })
  adRewardOfferId!: number;

  @Column({ type: 'varchar', length: 16 })
  status!: string;

  @Column({ name: 'reward_date_kst', type: 'date' })
  rewardDateKst!: string;

  /** Amount promised when the claim started; paid even if an operator edits the offer meanwhile. Null on old rows. */
  @Column({ name: 'reward_points', type: 'int', nullable: true })
  rewardPoints!: number | null;

  @Column({
    name: 'provider_event_id',
    type: 'varchar',
    length: 200,
    nullable: true,
    unique: true,
  })
  providerEventId!: string | null;

  @Column({
    name: 'reward_transaction_id',
    type: 'int',
    unsigned: true,
    nullable: true,
    unique: true,
  })
  rewardTransactionId!: string | null;

  @Column({
    name: 'started_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  startedAt!: Date;

  @Column({ name: 'completed_at', type: 'datetime', precision: 3, nullable: true })
  completedAt!: Date | null;

  /** First time the app called complete while the claim was still STARTED; such a claim is not reused by start. */
  @Column({ name: 'client_reported_at', type: 'datetime', precision: 3, nullable: true })
  clientReportedAt!: Date | null;
}
