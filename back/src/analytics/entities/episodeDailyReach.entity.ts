import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

/** Views that reached each 5% point (bucket 0..20) per episode and KST date. No personal identifiers; kept forever. */
@Entity({ name: 'episode_daily_reach' })
@Index('idx_episode_daily_reach_date', ['statDateKst'])
@Check('chk_episode_daily_reach_bucket', 'bucket BETWEEN 0 AND 20')
@Check('chk_episode_daily_reach_views', 'reached_views >= 0')
export class EpisodeDailyReach extends AuditedEntity {
  @PrimaryColumn({ name: 'episode_id', type: 'int', unsigned: true })
  episodeId!: number;

  @PrimaryColumn({ name: 'stat_date_kst', type: 'date' })
  statDateKst!: string;

  @PrimaryColumn({ type: 'tinyint', unsigned: true })
  bucket!: number;

  @Column({ name: 'reached_views', type: 'int' })
  reachedViews!: number;
}
