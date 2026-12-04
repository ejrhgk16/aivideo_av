import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleDestroy,
  Optional,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { clientIp } from './clientIp.js';
import { createRateLimitStore, type RateLimitStore } from './rateLimitStore.js';

export type RequestRateLimit = {
  /** Counter name; endpoints that share a name share one counter. */
  bucket: string;
  /** Requests allowed per window. */
  limit: number;
  windowSeconds: number;
  /** `user` counts per signed-in user (falls back to the client IP when the request has no user), `ip` per client IP. */
  by: 'user' | 'ip';
  /** Only requests this returns true for are counted (for example a list call that carries a search term). */
  when?: (request: Request) => boolean;
};

const RATE_LIMIT_KEY = 'requestRateLimit';

/** Marks a handler for RequestRateLimitGuard. Put the guard after any auth guard so the user is known. */
export const RateLimit = (limit: RequestRateLimit) => SetMetadata(RATE_LIMIT_KEY, limit);

/** Launch limits. Each is per user or per IP in a fixed window from the first counted request. */
export const RATE_LIMITS = {
  adClaimStart: { bucket: 'ad-claim-start', limit: 10, windowSeconds: 60, by: 'user' },
  episodePurchase: { bucket: 'episode-purchase', limit: 20, windowSeconds: 60, by: 'user' },
  search: {
    bucket: 'search',
    limit: 60,
    windowSeconds: 60,
    by: 'ip',
    when: (request) => typeof request.query.q === 'string' && request.query.q.trim() !== '',
  },
  socialLogin: { bucket: 'social-login', limit: 30, windowSeconds: 60, by: 'ip' },
} as const satisfies Record<string, RequestRateLimit>;

/**
 * Per-endpoint request limits. With `REDIS_URL` the counters are shared by every API instance (same store as the
 * login limit, falling back to this process when Redis fails); without it each instance counts on its own.
 * Over the limit: 429 HTTP_TOO_MANY_REQUESTS with `Retry-After` in seconds, and the handler does not run.
 * Nest creates one guard per module that uses it; buckets are separate keys, so that only adds a store connection.
 */
@Injectable()
export class RequestRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly logger = new Logger(RequestRateLimitGuard.name);
  private readonly store: RateLimitStore;

  constructor(
    private readonly reflector: Reflector,
    // Optional so modules built without ConfigModule (tests of one controller) can still create the guard.
    @Optional() config?: ConfigService,
  ) {
    this.store = createRateLimitStore(
      config ? config.get<string>('REDIS_URL') : process.env.REDIS_URL,
      'ratelimit:request:',
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const limit = this.reflector.get<RequestRateLimit | undefined>(RATE_LIMIT_KEY, context.getHandler());
    if (!limit) return true;
    const request = context.switchToHttp().getRequest<Request & { user?: { uuid?: string } }>();
    if (limit.when && !limit.when(request)) return true;

    const userUuid = limit.by === 'user' ? request.user?.uuid : undefined;
    const subject = userUuid ? `user:${userUuid}` : `ip:${clientIp(request)}`;
    const retryAfter = await this.store.consume(
      [{ key: `${limit.bucket}:{${subject}}`, limit: limit.limit }],
      limit.windowSeconds * 1000,
    );
    if (retryAfter === 0) return true;

    this.logger.warn(`Request limit reached: ${limit.bucket} (${limit.by})`);
    context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(retryAfter));
    throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
  }

  onModuleDestroy(): Promise<void> {
    return this.store.close();
  }
}
