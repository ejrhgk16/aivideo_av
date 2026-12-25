import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { ContentVideo, Drama, Episode } from '../content/entities/index.js';
import { User } from '../identity/entities/index.js';
import { assertPaidFeatureAllowed } from '../identity/guardianConsent.js';
import { EpisodeEntitlement, PointTransaction, Wallet } from './entities/index.js';
import type {
  PointHistoryItemResponse,
  PointHistoryPageResponse,
  PointTransactionType,
  PurchaseEpisodeResponse,
} from './pointResponses.js';
import type { PointBalanceResponse } from './adRewardResponses.js';
import { createPageResponse, getPageWindow } from '../common/pagination/pagination.js';
import {
  InsufficientPointsException,
  PointEpisodeNotFoundException,
  PointUserNotFoundException,
  PointWalletNotFoundException,
} from '../common/error/error.customExceptions.js';

export const POINT_HISTORY_PAGE_SIZE = 30;

type PointHistoryRow = {
  uuid: string;
  transactionType: PointTransactionType;
  amount: number | string;
  balanceAfter: number | string;
  createdAt: Date;
  dramaTitle: string | null;
  episodeNumber: number | string | null;
};

@Injectable()
export class PointService {
  constructor(private readonly dataSource: DataSource) {}

  async listTransactions(userUuid: string, page: number): Promise<PointHistoryPageResponse> {
    const { offset, limit } = getPageWindow(page, POINT_HISTORY_PAGE_SIZE);
    const rows = await this.dataSource.createQueryBuilder()
      .from(PointTransaction, 'point')
      .innerJoin(User, 'appUser', 'appUser.id = point.walletUserId AND appUser.uuid = :userUuid', { userUuid })
      .leftJoin(EpisodeEntitlement, 'entitlement',
        "point.transactionType = 'EPISODE_UNLOCK' AND entitlement.unlockTransactionId = point.id " +
        'AND entitlement.userId = point.walletUserId')
      .leftJoin(Episode, 'episode',
        "episode.id = entitlement.episodeId AND episode.status = 'PUBLISHED' " +
        'AND episode.publishedAt <= UTC_TIMESTAMP(3)')
      .leftJoin(Drama, 'drama',
        "drama.id = episode.dramaId AND drama.status = 'PUBLISHED' " +
        'AND drama.publishedAt <= UTC_TIMESTAMP(3)')
      .select('point.uuid', 'uuid')
      .addSelect('point.transactionType', 'transactionType')
      .addSelect('point.amount', 'amount')
      .addSelect('point.balanceAfter', 'balanceAfter')
      .addSelect('point.createdAt', 'createdAt')
      .addSelect('drama.title', 'dramaTitle')
      .addSelect('episode.episodeNumber', 'episodeNumber')
      .orderBy('point.createdAt', 'DESC')
      .addOrderBy('point.id', 'DESC')
      .offset(offset)
      .limit(limit)
      .getRawMany<PointHistoryRow>();
    const result = createPageResponse(rows, page, POINT_HISTORY_PAGE_SIZE);

    return {
      ...result,
      items: result.items.map<PointHistoryItemResponse>(row => ({
        uuid: row.uuid,
        transactionType: row.transactionType,
        amount: Number(row.amount),
        balanceAfter: Number(row.balanceAfter),
        createdAt: new Date(row.createdAt).toISOString(),
        episode: row.dramaTitle !== null && row.episodeNumber !== null
          ? { dramaTitle: row.dramaTitle, episodeNumber: Number(row.episodeNumber) }
          : null,
      })),
    };
  }

  /** Users without a wallet row have 0 points. */
  async getBalance(userUuid: string): Promise<PointBalanceResponse> {
    const row = await this.dataSource.createQueryBuilder()
      .from(User, 'appUser')
      .leftJoin(Wallet, 'wallet', 'wallet.userId = appUser.id')
      .select('wallet.availablePoints', 'availablePoints')
      .where('appUser.uuid = :userUuid', { userUuid })
      .getRawOne<{ availablePoints: number | string | null }>();
    if (!row) throw new PointUserNotFoundException();
    return { availablePoints: Number(row.availablePoints ?? 0) };
  }

  async purchaseSingle(
    userUuid: string,
    episodeUuid: string,
  ): Promise<PurchaseEpisodeResponse> {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const user = await manager.getRepository(User).findOneBy({ uuid: userUuid });
      if (!user) throw new PointUserNotFoundException();
      const wallet = await this.findLockedWallet(manager, user.id);
      const episode = await manager
        .getRepository(Episode)
        .createQueryBuilder('episode')
        .innerJoin(Drama, 'drama', 'drama.id = episode.dramaId')
        .where('episode.uuid = :episodeUuid', { episodeUuid })
        .andWhere('episode.status = :status AND drama.status = :status', {
          status: 'PUBLISHED',
        })
        .andWhere('episode.publishedAt <= :now AND drama.publishedAt <= :now', {
          now: new Date(),
        })
        .setLock('pessimistic_read')
        .getOne();

      if (!episode) throw new PointEpisodeNotFoundException();

      const entitlements = manager.getRepository(EpisodeEntitlement);
      const existing = await entitlements.findOneBy({
        userId: user.id,
        episodeId: episode.id,
      });
      if (existing || episode.pricePoints === 0) {
        return {
          episodeUuid,
          entitlementUuid: existing?.uuid ?? null,
          chargedPoints: 0,
          availablePoints: wallet?.availablePoints ?? 0,
        };
      }

      // Only a real charge is gated: free and already-owned episodes stay open to everyone.
      if (!wallet) throw new PointWalletNotFoundException();
      assertPaidFeatureAllowed(user);

      const fullVideo = await manager.getRepository(ContentVideo)
        .createQueryBuilder('video')
        .select('video.id')
        .where({ contentType: 'EPISODE', contentId: episode.id, kind: 'FULL' })
        .setLock('pessimistic_read')
        .limit(1)
        .getOne();
      if (!fullVideo) throw new PointEpisodeNotFoundException();

      const price = episode.pricePoints;
      if (wallet.availablePoints < price) {
        throw new InsufficientPointsException();
      }

      const availablePoints = wallet.availablePoints - price;
      const transactions = manager.getRepository(PointTransaction);
      const transaction = await transactions.save(
        transactions.create({
          uuid: randomUUID(),
          walletUserId: user.id,
          transactionType: 'EPISODE_UNLOCK',
          amount: -price,
          balanceAfter: availablePoints,
          idempotencyKey: `episode-purchase:${randomUUID()}`,
          memo: null,
        }),
      );
      const entitlementUuid = randomUUID();
      await entitlements.insert({
        uuid: entitlementUuid,
        userId: user.id,
        episodeId: episode.id,
        acquisitionType: 'POINT_PURCHASE',
        unlockTransactionId: transaction.id,
      });
      await manager.getRepository(Wallet).update(
        { userId: user.id },
        { availablePoints },
      );

      return { episodeUuid, entitlementUuid, chargedPoints: price, availablePoints };
    });
  }

  private findLockedWallet(manager: EntityManager, userId: number) {
    return manager.getRepository(Wallet).findOne({
      where: { userId },
      lock: { mode: 'pessimistic_write' },
    });
  }

}
