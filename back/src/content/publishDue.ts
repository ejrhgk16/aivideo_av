import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DataSource, EntityManager } from 'typeorm';
import dataSource from '../common/database/dataSource.js';
import { Drama } from './entities/drama.entity.js';
import { Episode } from './entities/episode.entity.js';

/**
 * Publishes SCHEDULED content whose scheduled time (`published_at`) has passed. Run by an external scheduler
 * (no in-process timer: the API runs on serverless instances).
 *   node dist/content/publishDue.js
 * Exit codes: 0 done, 1 failed, 2 another run holds the lock (nothing changed).
 *
 * Same rule as the admin publish buttons (admin/src/lib/publish.ts): only SCHEDULED rows change, an episode needs
 * its FULL video (otherwise playback would 404), and a drama needs a PUBLISHED episode that is already visible.
 * `published_at` is never changed and PUBLISHED or HIDDEN rows are never touched, so re-running is a no-op.
 */
export const PUBLISH_DUE_LOCK = 'aivideo.content_publish_due';

export class PublishDueLockedError extends Error {
  constructor() {
    super('Another content publish run holds the lock.');
    this.name = 'PublishDueLockedError';
  }
}

export type PublishDueResult = { episodes: number; dramas: number };

export async function publishDueContent(manager: EntityManager, now: Date): Promise<PublishDueResult> {
  const episodes = await manager.createQueryBuilder().update(Episode)
    .set({ status: 'PUBLISHED', updatedAt: now })
    .where("status = 'SCHEDULED' AND published_at <= :now", { now })
    .andWhere("EXISTS (SELECT 1 FROM content_videos video WHERE video.content_type = 'EPISODE' " +
      "AND video.content_id = episodes.id AND video.kind = 'FULL')")
    .execute();
  const dramas = await manager.createQueryBuilder().update(Drama)
    .set({ status: 'PUBLISHED', updatedAt: now })
    .where("status = 'SCHEDULED' AND published_at <= :now", { now })
    .andWhere("EXISTS (SELECT 1 FROM episodes episode WHERE episode.drama_id = dramas.id " +
      "AND episode.status = 'PUBLISHED' AND episode.published_at <= :now)", { now })
    .execute();
  return { episodes: episodes.affected ?? 0, dramas: dramas.affected ?? 0 };
}

/** Runs publishDueContent in one transaction while holding a MySQL named lock; throws PublishDueLockedError when taken. */
export async function runPublishDue(source: DataSource, now = new Date()): Promise<PublishDueResult> {
  // GET_LOCK belongs to one connection, so it is held on a dedicated query runner for the whole run.
  const runner = source.createQueryRunner();
  await runner.connect();
  try {
    // Raw SQL: MySQL named locks (GET_LOCK/RELEASE_LOCK) have no QueryBuilder equivalent. Timeout 0 = fail fast.
    const rows: { acquired: number | string | null }[] = await runner.query('SELECT GET_LOCK(?, 0) AS acquired', [PUBLISH_DUE_LOCK]);
    if (Number(rows[0]?.acquired) !== 1) throw new PublishDueLockedError();
    try {
      await runner.startTransaction();
      try {
        const result = await publishDueContent(runner.manager, now);
        await runner.commitTransaction();
        return result;
      } catch (error) {
        await runner.rollbackTransaction();
        throw error;
      }
    } finally {
      await runner.query('SELECT RELEASE_LOCK(?) AS released', [PUBLISH_DUE_LOCK]);
    }
  } finally {
    await runner.release();
  }
}

async function main(): Promise<number> {
  await dataSource.initialize();
  try {
    const { episodes, dramas } = await runPublishDue(dataSource);
    console.log(`content publish-due: published ${episodes} episodes, ${dramas} dramas`);
    return 0;
  } catch (error) {
    if (error instanceof PublishDueLockedError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  } finally {
    await dataSource.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    console.error('Content publish-due run failed.', error);
    process.exitCode = 1;
  });
}
