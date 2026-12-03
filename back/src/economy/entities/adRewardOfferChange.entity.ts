import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

/** Append-only log of admin edits to an ad reward offer. Written by admin/src/lib/adRewards.ts; back only owns the schema. */
@Entity({ name: 'ad_reward_offer_changes' })
@Index('idx_ad_reward_offer_changes_offer_created', ['adRewardOfferId', 'createdAt'])
export class AdRewardOfferChange extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ name: 'ad_reward_offer_id', type: 'int', unsigned: true })
  adRewardOfferId!: number;

  @Column({ name: 'operator_user_id', type: 'int', unsigned: true })
  operatorUserId!: number;

  @Column({ name: 'previous_reward_points', type: 'int' })
  previousRewardPoints!: number;

  @Column({ name: 'reward_points', type: 'int' })
  rewardPoints!: number;

  @Column({ name: 'previous_daily_limit', type: 'smallint' })
  previousDailyLimit!: number;

  @Column({ name: 'daily_limit', type: 'smallint' })
  dailyLimit!: number;

  @Column({ name: 'previous_is_active', type: 'tinyint', width: 1 })
  previousIsActive!: boolean;

  @Column({ name: 'is_active', type: 'tinyint', width: 1 })
  isActive!: boolean;
}
