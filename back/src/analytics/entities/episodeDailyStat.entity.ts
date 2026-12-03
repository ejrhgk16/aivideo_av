import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

/** Views, engaged views, completions and watch time per episode and KST date. No personal identifiers; kept forever. */
@Entity({ name: 'episode_daily_stats' })
@Index('idx_episode_daily_stats_date', ['statDateKst'])
@Check('chk_episode_daily_stats_counts', 'views >= 0 AND engaged_views >= 0 AND completions >= 0')
@Check('chk_episode_daily_stats_ms', 'watch_ms >= 0 AND duration_ms_sum >= 0')
export class EpisodeDailyStat extends AuditedEntity {
  @PrimaryColumn({ name: 'episode_id', type: 'int', unsigned: true })
  episodeId!: number;

  @PrimaryColumn({ name: 'stat_date_kst', type: 'date' })
  statDateKst!: string;

  @Column({ type: 'int' })
  views!: number;

  @Column({ name: 'engaged_views', type: 'int' })
  engagedViews!: number;

  @Column({ type: 'int' })
  completions!: number;

  @Column({ name: 'watch_ms', type: 'bigint' })
  watchMs!: string;

  @Column({ name: 'duration_ms_sum', type: 'bigint' })
  durationMsSum!: string;
}
