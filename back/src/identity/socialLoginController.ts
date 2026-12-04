import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { InvalidSocialLoginInputException } from '../common/error/error.customExceptions.js';
import { RATE_LIMITS, RateLimit, RequestRateLimitGuard } from '../common/http/requestRateLimit.js';
import type { SocialSessionResponse } from './identityResponses.js';
import { usesRefreshCookie, webSession } from './refreshCookie.js';
import { SocialLoginService } from './socialLoginService.js';
import {
  allowedRedirectUris,
  mockUserIdPattern,
  nativeReturnUri,
  providerMode,
  socialProviderKeys,
  type SocialProviderKey,
} from './socialProviders.js';

const pkcePattern = /^[A-Za-z0-9._~-]{43,128}$/;
const challengePattern = /^[A-Za-z0-9_-]{43,128}$/;
const callbackParams = ['code', 'state', 'error', 'error_description'] as const;

function providerKey(raw: string): SocialProviderKey {
  if (!(socialProviderKeys as readonly string[]).includes(raw)) throw new NotFoundException();
  return raw as SocialProviderKey;
}

function objectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InvalidSocialLoginInputException();
  return body as Record<string, unknown>;
}

function redirectUri(raw: unknown): string {
  if (typeof raw !== 'string' || !allowedRedirectUris().includes(raw)) throw new InvalidSocialLoginInputException();
  return raw;
}

function optional(raw: unknown, pattern: RegExp): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !pattern.test(raw)) throw new InvalidSocialLoginInputException();
  return raw;
}

/**
 * Google and Kakao take PKCE, so the app must always send it: a leaked authorization code is then useless without the
 * verifier that only the app holds. Naver has no PKCE and relies on `state`.
 */
function pkceFor(provider: SocialProviderKey, value: string | null): string | null {
  if (provider !== 'naver' && value === null) throw new InvalidSocialLoginInputException();
  return value;
}

function requiredText(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > maxLength) throw new InvalidSocialLoginInputException();
  return raw;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

@Controller('auth/social')
export class SocialLoginController {
  constructor(private readonly socialLoginService: SocialLoginService) {}

  @Post(':provider/authorize')
  @HttpCode(200)
  @UseGuards(RequestRateLimitGuard)
  @RateLimit(RATE_LIMITS.socialLogin)
  authorize(
    @Param('provider') rawProvider: string,
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ authorizeUrl: string; state: string }> {
    response.setHeader('Cache-Control', 'no-store');
    const provider = providerKey(rawProvider);
    const input = objectBody(body);
    return this.socialLoginService.authorize(provider, {
      redirectUri: redirectUri(input.redirectUri),
      codeChallenge: pkceFor(provider, optional(input.codeChallenge, challengePattern)),
    }, `${request.protocol}://${request.get('host') ?? 'localhost'}`);
  }

  @Post(':provider')
  @HttpCode(200)
  @UseGuards(RequestRateLimitGuard)
  @RateLimit(RATE_LIMITS.socialLogin)
  async login(
    @Param('provider') rawProvider: string,
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SocialSessionResponse | Omit<SocialSessionResponse, 'refreshToken'>> {
    response.setHeader('Cache-Control', 'no-store');
    const provider = providerKey(rawProvider);
    const cookieMode = usesRefreshCookie(request);
    const input = objectBody(body);
    const session = await this.socialLoginService.login(provider, {
      code: requiredText(input.code, 2048),
      state: requiredText(input.state, 4096),
      redirectUri: redirectUri(input.redirectUri),
      codeVerifier: pkceFor(provider, optional(input.codeVerifier, pkcePattern)),
    });
    return cookieMode ? webSession(session, response) : session;
  }

  /** Native apps register this http(s) URL with providers; it forwards the result to the app scheme. */
  @Get('callback')
  callback(@Query() query: Record<string, unknown>, @Res() response: Response): void {
    const target = new URL(nativeReturnUri());
    for (const key of callbackParams) {
      const value = query[key];
      if (typeof value === 'string') target.searchParams.set(key, value);
    }
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(302, target.toString());
  }

  /** Development-only stand-in for a provider consent page, used while provider keys are empty. */
  @Get('dev/authorize')
  devAuthorize(@Query() query: Record<string, unknown>, @Res() response: Response): void {
    const provider = providerKey(typeof query.provider === 'string' ? query.provider : '');
    if (providerMode(provider) !== 'mock') throw new NotFoundException();
    const target = redirectUri(query.redirect_uri);
    const state = requiredText(query.state, 4096);
    response.setHeader('Cache-Control', 'no-store');

    if (query.cancel === '1' || typeof query.mockUserId === 'string') {
      const url = new URL(target);
      if (query.cancel === '1') url.searchParams.set('error', 'access_denied');
      else {
        const mockUserId = query.mockUserId as string;
        if (!mockUserIdPattern.test(mockUserId)) throw new InvalidSocialLoginInputException();
        url.searchParams.set('code', `mock.${mockUserId}`);
      }
      url.searchParams.set('state', state);
      response.redirect(302, url.toString());
      return;
    }

    const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
    const fields = hidden('provider', provider) + hidden('redirect_uri', target) + hidden('state', state);
    response.type('html').send(`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>개발용 ${provider} 로그인</title></head>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;padding:0 16px">
<h1>개발용 ${provider} 로그인</h1>
<p>제공자 키가 없어 개발 서버가 대신 응답합니다. 같은 ID로 다시 로그인하면 같은 계정입니다.</p>
<form method="get" action="/auth/social/dev/authorize">${fields}
<label>테스트 사용자 ID <input name="mockUserId" value="tester1" pattern="[A-Za-z0-9_-]{1,64}" required></label>
<p><button type="submit">로그인</button></p></form>
<form method="get" action="/auth/social/dev/authorize">${fields}${hidden('cancel', '1')}<button type="submit">취소</button></form>
</body></html>`);
  }
}
