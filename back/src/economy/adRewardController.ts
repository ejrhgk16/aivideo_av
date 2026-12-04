import {
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../identity/jwtAuthGuard.js';
import { RATE_LIMITS, RateLimit, RequestRateLimitGuard } from '../common/http/requestRateLimit.js';
import { AdRewardService } from './adRewardService.js';
import type {
  AdMobSsvCallbackResponse,
  AdRewardClaimCompleteResponse,
  AdRewardClaimStartResponse,
  AdRewardOfferListResponse,
} from './adRewardResponses.js';
import {
  AdRewardSsvInvalidSignatureException,
  AdRewardSsvRejectedException,
} from '../common/error/error.customExceptions.js';

type AuthenticatedRequest = Request & { user: { uuid: string } };

@Controller('me/ad-rewards')
@UseGuards(JwtAuthGuard)
export class AdRewardController {
  constructor(private readonly adRewardService: AdRewardService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  listOffers(@Req() request: AuthenticatedRequest): Promise<AdRewardOfferListResponse> {
    return this.adRewardService.listOffers(request.user.uuid);
  }

  @Post(':offerUuid/claims')
  @HttpCode(201)
  @UseGuards(RequestRateLimitGuard)
  @RateLimit(RATE_LIMITS.adClaimStart)
  startClaim(
    @Req() request: AuthenticatedRequest,
    @Param('offerUuid') offerUuid: string,
  ): Promise<AdRewardClaimStartResponse> {
    return this.adRewardService.startClaim(request.user.uuid, offerUuid);
  }

  @Post('claims/:claimUuid/complete')
  @HttpCode(200)
  completeClaim(
    @Req() request: AuthenticatedRequest,
    @Param('claimUuid') claimUuid: string,
  ): Promise<AdRewardClaimCompleteResponse> {
    return this.adRewardService.completeClaim(request.user.uuid, claimUuid);
  }
}

/** Public AdMob server-side verification callback. Authenticity comes from Google's signature, not a JWT. */
@Controller('ad-rewards/ssv')
export class AdMobSsvController {
  private readonly logger = new Logger(AdMobSsvController.name);

  constructor(private readonly adRewardService: AdRewardService) {}

  @Get('admob')
  @Header('Cache-Control', 'no-store')
  async admob(@Req() request: Request): Promise<AdMobSsvCallbackResponse> {
    // The signature covers the query string bytes exactly as sent, so the parsed `request.query` is not used.
    const url = request.originalUrl;
    const rawQuery = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
    try {
      return await this.adRewardService.handleAdMobCallback(rawQuery);
    } catch (error) {
      if (error instanceof AdRewardSsvRejectedException) {
        this.logger.warn(`AdMob SSV callback rejected: ${error.reason}`);
      } else if (error instanceof AdRewardSsvInvalidSignatureException) {
        this.logger.warn('AdMob SSV callback has an invalid signature');
      }
      throw error;
    }
  }
}
