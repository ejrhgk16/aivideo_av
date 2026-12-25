import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  InvalidTokenException,
  InvalidTokenInputException,
  InvalidLoginInputException,
  LoginFailedException,
  TooManyLoginAttemptsException,
} from '../common/error/error.customExceptions.js';
import { clientIp } from '../common/http/clientIp.js';
import { clearRefreshCookie, readRefreshCookie, usesRefreshCookie, webSession } from './refreshCookie.js';
import { LoginAttemptLimiter } from './loginAttemptLimiter.js';
import { LoginService } from './loginService.js';
import { TokenService } from './tokenService.js';
import type { NativeSessionResponse, WebSessionResponse } from './identityResponses.js';

@Controller('auth')
export class LoginController {
  private readonly logger = new Logger(LoginController.name);

  constructor(
    private readonly loginService: LoginService,
    private readonly tokenService: TokenService,
    private readonly loginAttempts: LoginAttemptLimiter,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NativeSessionResponse | WebSessionResponse> {
    response.setHeader('Cache-Control', 'no-store');
    const cookieMode = usesRefreshCookie(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new InvalidLoginInputException();
    }

    const input = body as Record<string, unknown>;
    if (
      typeof input.loginId !== 'string' ||
      !input.loginId.trim() ||
      input.loginId.length > 100 ||
      typeof input.password !== 'string' ||
      !input.password.trim()
    ) {
      throw new InvalidLoginInputException();
    }

    // Same resolution as the other IP limits: TRUST_PROXY decides whether X-Forwarded-For is read.
    const ip = clientIp(request);
    const retryAfter = await this.loginAttempts.reserveAttempt(ip, input.loginId);
    if (retryAfter > 0) {
      // The resolved IP (never the loginId), so operators can check TRUST_PROXY against a known client after deploy.
      this.logger.warn(`Login attempt limit reached for client IP ${ip}`);
      response.setHeader('Retry-After', String(retryAfter));
      throw new TooManyLoginAttemptsException();
    }

    let session: NativeSessionResponse;
    try {
      session = await this.loginService.login({ loginId: input.loginId, password: input.password });
    } catch (error) {
      if (!(error instanceof LoginFailedException)) await this.loginAttempts.cancelAttempt(ip, input.loginId);
      throw error;
    }
    await this.loginAttempts.recordSuccess(ip, input.loginId);
    return cookieMode ? webSession(session, response) : session;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NativeSessionResponse | WebSessionResponse | void> {
    response.setHeader('Cache-Control', 'no-store');
    if (!usesRefreshCookie(request)) return this.tokenService.refresh(this.readRefreshToken(body));
    try {
      const refreshToken = readRefreshCookie(request);
      if (refreshToken === null) {
        response.status(HttpStatus.NO_CONTENT);
        return;
      }
      return webSession(await this.tokenService.refresh(refreshToken), response);
    } catch (error) {
      if (error instanceof InvalidTokenException) clearRefreshCookie(response);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    if (!usesRefreshCookie(request)) {
      await this.tokenService.logout(this.readRefreshToken(body));
      return;
    }
    try {
      const refreshToken = readRefreshCookie(request);
      if (refreshToken !== null) await this.tokenService.logout(refreshToken);
    } catch (error) {
      // A token the server already rejects cannot restore a session, so the cookie is cleared as before.
      // Any other failure (DB down, timeout) keeps the cookie: the session was not revoked, and clearing only the
      // cookie would let the next reload look logged out while the server session stays alive. The client retries.
      if (error instanceof InvalidTokenException) clearRefreshCookie(response);
      throw error;
    }
    // Reached only after the server session is revoked (or there was no cookie to revoke).
    clearRefreshCookie(response);
  }

  private readRefreshToken(body: unknown): string {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new InvalidTokenInputException();
    }
    const refreshToken = (body as Record<string, unknown>).refreshToken;
    if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
      throw new InvalidTokenInputException();
    }
    return refreshToken;
  }
}
