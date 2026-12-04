import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

@Entity({ name: 'ad_reward_offers' })
@Check('chk_ad_reward_offers_reward_points_positive', 'reward_points > 0')
@Check('chk_ad_reward_offers_daily_limit_positive', 'daily_limit > 0')
export class AdRewardOffer extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id!: number;

  @Column({ type: 'char', length: 36, unique: true })
  uuid!: string;

  @Column({ type: 'varchar', length: 50, unique: true })
  code!: string;

  @Column({ name: 'reward_points', type: 'int' })
  rewardPoints!: number;

  @Column({ name: 'daily_limit', type: 'smallint' })
  dailyLimit!: number;

  @Column({ name: 'is_active', type: 'tinyint', width: 1, default: 1 })
  isActive!: boolean;

  /**
   * AdMob rewarded ad unit per platform (`ca-app-pub-…/…`). AdMob pays the amount set on the unit, so each offer
   * needs its own unit whose reward amount equals reward_points. With AdMob, an offer without any unit is hidden.
   */
  @Column({ name: 'ad_unit_id_android', type: 'varchar', length: 100, nullable: true })
  adUnitIdAndroid!: string | null;

  @Column({ name: 'ad_unit_id_ios', type: 'varchar', length: 100, nullable: true })
  adUnitIdIos!: string | null;
}
