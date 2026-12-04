import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { InvalidOnboardingInputException } from '../common/error/error.customExceptions.js';
import type { GuardianConsentResponse, MeResponse, OnboardingResponse } from './identityResponses.js';
import { JwtAuthGuard } from './jwtAuthGuard.js';
import { OnboardingService, REQUIRED_TERMS_VERSIONS } from './onboardingService.js';

type AuthenticatedRequest = Request & { user: { uuid: string } };

const maxAge = 120;
const kstOffsetMs = 9 * 60 * 60 * 1000;

/** Accepts a real calendar date that is not after today in KST and at most 120 years ago (만 나이). */
export function parseBirthDate(raw: unknown, now = new Date()): string {
  if (typeof raw !== 'string') throw new InvalidOnboardingInputException();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw new InvalidOnboardingInputException();
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new InvalidOnboardingInputException();
  }
  const kst = new Date(now.getTime() + kstOffsetMs);
  const today = { year: kst.getUTCFullYear(), month: kst.getUTCMonth() + 1, day: kst.getUTCDate() };
  const beforeBirthday = today.month < month || (today.month === month && today.day < day);
  const age = today.year - year - (beforeBirthday ? 1 : 0);
  if (age < 0 || age > maxAge) throw new InvalidOnboardingInputException();
  return raw;
}

/** The client must echo exactly the current version of every required document. */
export function assertRequiredAgreements(raw: unknown): void {
  if (!Array.isArray(raw)) throw new InvalidOnboardingInputException();
  const required = Object.entries(REQUIRED_TERMS_VERSIONS);
  if (raw.length !== required.length) throw new InvalidOnboardingInputException();
  for (const [type, version] of required) {
    const matches = raw.filter((item: unknown) => item !== null && typeof item === 'object' &&
      (item as Record<string, unknown>).type === type && (item as Record<string, unknown>).version === version);
    if (matches.length !== 1) throw new InvalidOnboardingInputException();
  }
}

@Controller('me')
@UseGuards(JwtAuthGuard)
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Post('onboarding')
  @HttpCode(200)
  complete(@Req() request: AuthenticatedRequest, @Body() body: unknown): Promise<OnboardingResponse> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InvalidOnboardingInputException();
    const input = body as Record<string, unknown>;
    const birthDate = parseBirthDate(input.birthDate);
    assertRequiredAgreements(input.agreements);
    return this.onboardingService.complete(request.user.uuid, { birthDate });
  }

  /** Who am I, and is the guardian-consent rule blocking purchase and ad rewards right now. */
  @Get()
  me(@Req() request: AuthenticatedRequest): Promise<MeResponse> {
    return this.onboardingService.me(request.user.uuid);
  }

  @Post('guardian-consent/request')
  @HttpCode(200)
  requestGuardianConsent(@Req() request: AuthenticatedRequest): Promise<GuardianConsentResponse> {
    return this.onboardingService.requestGuardianConsent(request.user.uuid);
  }
}
