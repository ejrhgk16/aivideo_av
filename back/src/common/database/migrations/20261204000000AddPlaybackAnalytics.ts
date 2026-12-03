import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';

const auditedColumns = () => [
  { name: 'created_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
  { name: 'updated_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
];

const tables = ['playback_sessions', 'episode_daily_stats', 'episode_daily_reach'] as const;

async function addCheck(queryRunner: QueryRunner, table: string, name: string, expression: string): Promise<void> {
  // TypeORM's MySQL driver does not create CHECK constraints from Table options; follow InitAiDrama.
  await queryRunner.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` CHECK (${expression})`);
}

/** Analytics phase 1 (playback metrics): raw playback sessions and the KST daily episode aggregates. */
export class AddPlaybackAnalytics20261204000000 implements MigrationInterface {
  name = 'AddPlaybackAnalytics20261204000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of tables) {
      if (await queryRunner.hasTable(table)) {
        throw new Error(`${table} already exists; inspect the schema before migrating.`);
      }
    }

    await queryRunner.createTable(new Table({
      name: 'playback_sessions',
      engine: 'InnoDB',
      columns: [
        { name: 'id', type: 'bigint', unsigned: true, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'uuid', type: 'char', length: '36', isNullable: false, isUnique: true },
        { name: 'video_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'episode_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'drama_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'user_id', type: 'int', unsigned: true, isNullable: true },
        { name: 'install_id', type: 'char', length: '36', isNullable: true },
        { name: 'duration_ms', type: 'int', isNullable: false },
        { name: 'started_at', type: 'datetime', precision: 3, isNullable: true },
        { name: 'last_played_at', type: 'datetime', precision: 3, isNullable: true },
        { name: 'last_event_at', type: 'datetime', precision: 3, isNullable: true },
        { name: 'ended_at', type: 'datetime', precision: 3, isNullable: true },
        { name: 'watched_ms', type: 'int', default: 0, isNullable: false },
        { name: 'max_reached_ms', type: 'int', default: 0, isNullable: false },
        ...auditedColumns(),
      ],
      indices: [
        { name: 'idx_playback_sessions_started_at', columnNames: ['started_at'] },
        { name: 'idx_playback_sessions_install_started', columnNames: ['install_id', 'started_at'] },
        { name: 'idx_playback_sessions_created_at', columnNames: ['created_at'] },
        { name: 'idx_playback_sessions_user_id', columnNames: ['user_id'] },
      ],
    }));
    await addCheck(queryRunner, 'playback_sessions', 'chk_playback_sessions_duration_ms', 'duration_ms > 0');
    await addCheck(queryRunner, 'playback_sessions', 'chk_playback_sessions_watched_ms', 'watched_ms >= 0');
    await addCheck(queryRunner, 'playback_sessions', 'chk_playback_sessions_max_reached_ms', 'max_reached_ms >= 0');

    await queryRunner.createTable(new Table({
      name: 'episode_daily_stats',
      engine: 'InnoDB',
      columns: [
        { name: 'episode_id', type: 'int', unsigned: true, isPrimary: true },
        { name: 'stat_date_kst', type: 'date', isPrimary: true },
        { name: 'views', type: 'int', isNullable: false },
        { name: 'engaged_views', type: 'int', isNullable: false },
        { name: 'completions', type: 'int', isNullable: false },
        { name: 'watch_ms', type: 'bigint', isNullable: false },
        { name: 'duration_ms_sum', type: 'bigint', isNullable: false },
        ...auditedColumns(),
      ],
      indices: [{ name: 'idx_episode_daily_stats_date', columnNames: ['stat_date_kst'] }],
    }));
    await addCheck(queryRunner, 'episode_daily_stats', 'chk_episode_daily_stats_counts',
      'views >= 0 AND engaged_views >= 0 AND completions >= 0');
    await addCheck(queryRunner, 'episode_daily_stats', 'chk_episode_daily_stats_ms', 'watch_ms >= 0 AND duration_ms_sum >= 0');

    await queryRunner.createTable(new Table({
      name: 'episode_daily_reach',
      engine: 'InnoDB',
      columns: [
        { name: 'episode_id', type: 'int', unsigned: true, isPrimary: true },
        { name: 'stat_date_kst', type: 'date', isPrimary: true },
        { name: 'bucket', type: 'tinyint', unsigned: true, isPrimary: true },
        { name: 'reached_views', type: 'int', isNullable: false },
        ...auditedColumns(),
      ],
      indices: [{ name: 'idx_episode_daily_reach_date', columnNames: ['stat_date_kst'] }],
    }));
    await addCheck(queryRunner, 'episode_daily_reach', 'chk_episode_daily_reach_bucket', 'bucket BETWEEN 0 AND 20');
    await addCheck(queryRunner, 'episode_daily_reach', 'chk_episode_daily_reach_views', 'reached_views >= 0');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...tables].reverse()) await queryRunner.dropTable(table, true);
  }
}
