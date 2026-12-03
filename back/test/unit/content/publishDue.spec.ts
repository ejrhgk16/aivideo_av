import { describe, expect, it, vi } from 'vitest';
import type { DataSource, EntityManager } from 'typeorm';
import { Drama } from '../../../src/content/entities/drama.entity.js';
import { Episode } from '../../../src/content/entities/episode.entity.js';
import {
  PUBLISH_DUE_LOCK,
  PublishDueLockedError,
  publishDueContent,
  runPublishDue,
} from '../../../src/content/publishDue.js';

const NOW = new Date('2026-12-03T09:00:00.000Z');

function updateBuilder(affected: number) {
  const calls: { entity?: unknown; set?: unknown; where: string[]; params: Record<string, unknown>[] } = { where: [], params: [] };
  const builder = {
    update: vi.fn((entity: unknown) => { calls.entity = entity; return builder; }),
    set: vi.fn((values: unknown) => { calls.set = values; return builder; }),
    where: vi.fn((sql: string, params?: Record<string, unknown>) => { calls.where.push(sql); if (params) calls.params.push(params); return builder; }),
    andWhere: vi.fn((sql: string, params?: Record<string, unknown>) => { calls.where.push(sql); if (params) calls.params.push(params); return builder; }),
    execute: vi.fn(async () => ({ affected })),
  };
  return { builder, calls };
}

function manager(episodes = 2, dramas = 1) {
  const updates = [updateBuilder(episodes), updateBuilder(dramas)];
  let next = 0;
  return { manager: { createQueryBuilder: () => updates[next++].builder } as unknown as EntityManager, updates };
}

describe('publishDueContent', () => {
  it('publishes due SCHEDULED episodes with a FULL video, then due SCHEDULED dramas with a visible published episode', async () => {
    const { manager: em, updates: [episodes, dramas] } = manager();
    await expect(publishDueContent(em, NOW)).resolves.toEqual({ episodes: 2, dramas: 1 });

    expect(episodes.calls.entity).toBe(Episode);
    expect(episodes.calls.set).toEqual({ status: 'PUBLISHED', updatedAt: NOW });
    expect(episodes.calls.where.join(' ')).toMatch(/status = 'SCHEDULED' AND published_at <= :now/);
    expect(episodes.calls.where.join(' ')).toMatch(/video\.content_type = 'EPISODE'.*video\.kind = 'FULL'/);
    expect(episodes.calls.params).toEqual([{ now: NOW }]);

    expect(dramas.calls.entity).toBe(Drama);
    expect(dramas.calls.set).toEqual({ status: 'PUBLISHED', updatedAt: NOW });
    expect(dramas.calls.where.join(' ')).toMatch(/status = 'SCHEDULED' AND published_at <= :now/);
    expect(dramas.calls.where.join(' ')).toMatch(/episode\.status = 'PUBLISHED' AND episode\.published_at <= :now/);
    // published_at is never rewritten: it stays the scheduled time.
    expect(JSON.stringify([episodes.calls.set, dramas.calls.set])).not.toContain('publishedAt');
  });
});

function source(acquired: number | null, work = manager()) {
  const query = vi.fn(async (sql: string) => (sql.includes('GET_LOCK') ? [{ acquired }] : [{ released: 1 }]));
  const runner = {
    connect: vi.fn(),
    release: vi.fn(),
    query,
    startTransaction: vi.fn(),
    commitTransaction: vi.fn(),
    rollbackTransaction: vi.fn(),
    manager: work.manager,
  };
  return { dataSource: { createQueryRunner: () => runner } as unknown as DataSource, runner };
}

describe('runPublishDue', () => {
  it('runs in one transaction under the named lock and releases both', async () => {
    const { dataSource, runner } = source(1);
    await expect(runPublishDue(dataSource, NOW)).resolves.toEqual({ episodes: 2, dramas: 1 });
    expect(runner.query).toHaveBeenNthCalledWith(1, 'SELECT GET_LOCK(?, 0) AS acquired', [PUBLISH_DUE_LOCK]);
    expect(runner.query).toHaveBeenLastCalledWith('SELECT RELEASE_LOCK(?) AS released', [PUBLISH_DUE_LOCK]);
    expect(runner.commitTransaction).toHaveBeenCalled();
    expect(runner.release).toHaveBeenCalled();
  });

  it('changes nothing when another run holds the lock', async () => {
    const { dataSource, runner } = source(0);
    await expect(runPublishDue(dataSource, NOW)).rejects.toBeInstanceOf(PublishDueLockedError);
    expect(runner.startTransaction).not.toHaveBeenCalled();
    expect(runner.release).toHaveBeenCalled();
  });

  it('rolls back and releases the lock when an update fails', async () => {
    const work = manager();
    work.updates[1].builder.execute.mockRejectedValue(new Error('db down'));
    const { dataSource, runner } = source(1, work);
    await expect(runPublishDue(dataSource, NOW)).rejects.toThrow('db down');
    expect(runner.rollbackTransaction).toHaveBeenCalled();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.query).toHaveBeenLastCalledWith('SELECT RELEASE_LOCK(?) AS released', [PUBLISH_DUE_LOCK]);
  });
});
