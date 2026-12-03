import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AuditedEntity } from '../../common/entities/auditedEntity.entity.js';

/** One issued main-episode playback session: the raw source of views, watch time, completion and reach. Kept 90 days. */
@Entity({ name: 'playback_sessions' })
@Index('idx_playback_sessions_started_at', ['startedAt'])
@Index('idx_playback_sessions_install_started', ['installId', 'startedAt'])
@Index('idx_playback_sessions_created_at', ['createdAt'])
@Index('idx_playback_sessions_user_id', ['userId'])
@Check('chk_playback_sessions_duration_ms', 'duration_ms > 0')
@Check('chk_playback_sessions_watched_ms', 'watched_ms >= 0')
@Check('chk_playback_sessions_max_reached_ms', 'max_reached_ms >= 0')
export class PlaybackSession extends AuditedEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ type: 'char', length: 36, unique: true })
  uuid!: string;

  @Column({ name: 'video_id', type: 'int', unsigned: true })
  videoId!: number;

  @Column({ name: 'episode_id', type: 'int', unsigned: true })
  episodeId!: number;

  @Column({ name: 'drama_id', type: 'int', unsigned: true })
  dramaId!: number;

  @Column({ name: 'user_id', type: 'int', unsigned: true, nullable: true })
  userId!: number | null;

  @Column({ name: 'install_id', type: 'char', length: 36, nullable: true })
  installId!: string | null;

  @Column({ name: 'duration_ms', type: 'int' })
  durationMs!: number;

  @Column({ name: 'started_at', type: 'datetime', precision: 3, nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'last_played_at', type: 'datetime', precision: 3, nullable: true })
  lastPlayedAt!: Date | null;

  @Column({ name: 'last_event_at', type: 'datetime', precision: 3, nullable: true })
  lastEventAt!: Date | null;

  @Column({ name: 'ended_at', type: 'datetime', precision: 3, nullable: true })
  endedAt!: Date | null;

  @Column({ name: 'watched_ms', type: 'int', default: 0 })
  watchedMs!: number;

  @Column({ name: 'max_reached_ms', type: 'int', default: 0 })
  maxReachedMs!: number;
}
