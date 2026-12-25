import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { clientIp } from '../common/http/clientIp.js';
import { OptionalJwtAuthGuard } from '../identity/optionalJwtAuthGuard.js';
import { parseBatch } from './analyticsEvents.js';
import { AnalyticsEventService } from './analyticsEventService.js';
import { FixedWindowLimiter } from './fixedWindowLimiter.js';

export const EVENT_REQUEST_LIMIT_PER_INSTALL = 30;
export const EVENT_REQUEST_LIMIT_PER_IP = 300;

/**
 * App analytics events (anonymous allowed). Optional JWT: an invalid Authorization header is 401. Phase 1 stores only
 * playback events, whose user was fixed when the playback API issued the session, so the JWT user is not used yet.
 */
@Controller('analytics')
export class AnalyticsEventController {
  private readonly ipLimiter = new FixedWindowLimiter(EVENT_REQUEST_LIMIT_PER_IP, 60_000);
  private readonly installLimiter = new FixedWindowLimiter(EVENT_REQUEST_LIMIT_PER_INSTALL, 60_000);

  constructor(private readonly analyticsEventService: AnalyticsEventService) {}

  @Post('events')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(OptionalJwtAuthGuard)
  async collect(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const tooMany = (retryAfter: number) => {
      response.setHeader('Retry-After', String(retryAfter));
      return new HttpException('Too many analytics requests', HttpStatus.TOO_MANY_REQUESTS);
    };
    const now = Date.now();
    const ipRetryAfter = await this.ipLimiter.hit(clientIp(request), now);
    if (ipRetryAfter > 0) throw tooMany(ipRetryAfter);

    const batch = parseBatch(body);
    if (batch === null) throw new BadRequestException('Invalid analytics event batch');

    const installRetryAfter = await this.installLimiter.hit(batch.installId, now);
    if (installRetryAfter > 0) throw tooMany(installRetryAfter);

    await this.analyticsEventService.record(batch, new Date(now));
  }
}
