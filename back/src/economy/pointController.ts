import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { PointService } from './pointService.js';
import { JwtAuthGuard } from '../identity/jwtAuthGuard.js';
import { RATE_LIMITS, RateLimit, RequestRateLimitGuard } from '../common/http/requestRateLimit.js';
import type { PointBalanceResponse } from './adRewardResponses.js';
import type {
  PointHistoryPageResponse,
  PurchaseEpisodeResponse,
} from './pointResponses.js';
import { POINT_HISTORY_PAGE_SIZE } from './pointService.js';
import { parsePage } from '../common/pagination/pagination.js';

type AuthenticatedRequest = Request & { user: { uuid: string } };

@Controller('me')
@UseGuards(JwtAuthGuard)
export class PointController {
  constructor(private readonly pointService: PointService) {}

  @Get('points')
  @Header('Cache-Control', 'no-store')
  getBalance(@Req() request: AuthenticatedRequest): Promise<PointBalanceResponse> {
    return this.pointService.getBalance(request.user.uuid);
  }

  @Get('points/transactions')
  listTransactions(
    @Req() request: AuthenticatedRequest,
    @Query('page') rawPage: unknown,
  ): Promise<PointHistoryPageResponse> {
    const page = parsePage(rawPage, POINT_HISTORY_PAGE_SIZE);
    return this.pointService.listTransactions(request.user.uuid, page);
  }

  @Post('episodes/:episodeUuid/purchaseSingle')
  @HttpCode(200)
  @UseGuards(RequestRateLimitGuard)
  @RateLimit(RATE_LIMITS.episodePurchase)
  purchaseSingle(
    @Req() request: AuthenticatedRequest,
    @Param('episodeUuid') episodeUuid: string,
  ): Promise<PurchaseEpisodeResponse> {
    return this.pointService.purchaseSingle(request.user.uuid, episodeUuid);
  }
}
