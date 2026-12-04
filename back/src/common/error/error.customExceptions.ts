import { HttpStatus } from '@nestjs/common';
import { BaseException } from './error.baseException.js';
import { ErrorCodeEnum } from './error.enum.js';

export class InvalidLoginInputException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidLoginInput, 'InvalidLoginInput', HttpStatus.BAD_REQUEST);
  }
}

export class LoginFailedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.LoginFailed, 'LoginFailed', HttpStatus.UNAUTHORIZED);
  }
}

export class TooManyLoginAttemptsException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.TooManyLoginAttempts, 'TooManyLoginAttempts', HttpStatus.TOO_MANY_REQUESTS);
  }
}

export class InvalidTokenInputException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidTokenInput, 'InvalidTokenInput', HttpStatus.BAD_REQUEST);
  }
}

export class InvalidTokenException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidToken, 'InvalidToken', HttpStatus.UNAUTHORIZED);
  }
}

export class PointUserNotFoundException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.PointUserNotFound, 'PointUserNotFound', HttpStatus.NOT_FOUND);
  }
}

export class PointWalletNotFoundException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.PointWalletNotFound, 'PointWalletNotFound', HttpStatus.NOT_FOUND);
  }
}

export class PointEpisodeNotFoundException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.PointEpisodeNotFound, 'PointEpisodeNotFound', HttpStatus.NOT_FOUND);
  }
}

export class InsufficientPointsException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InsufficientPoints, 'InsufficientPoints', HttpStatus.CONFLICT);
  }
}

export class EpisodeAccessDeniedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.EpisodeAccessDenied, 'EpisodeAccessDenied', HttpStatus.FORBIDDEN);
  }
}

export class InvalidSocialLoginInputException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidSocialLoginInput, 'InvalidSocialLoginInput', HttpStatus.BAD_REQUEST);
  }
}

export class InvalidSocialStateException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidSocialState, 'InvalidSocialState', HttpStatus.BAD_REQUEST);
  }
}

export class SocialLoginFailedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.SocialLoginFailed, 'SocialLoginFailed', HttpStatus.UNAUTHORIZED);
  }
}

export class SocialProviderUnavailableException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.SocialProviderUnavailable, 'SocialProviderUnavailable', HttpStatus.SERVICE_UNAVAILABLE);
  }
}

export class SocialProviderErrorException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.SocialProviderError, 'SocialProviderError', HttpStatus.BAD_GATEWAY);
  }
}

export class AccountUnavailableException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AccountUnavailable, 'AccountUnavailable', HttpStatus.FORBIDDEN);
  }
}

export class InvalidOnboardingInputException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidOnboardingInput, 'InvalidOnboardingInput', HttpStatus.BAD_REQUEST);
  }
}

export class OnboardingAlreadyCompletedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.OnboardingAlreadyCompleted, 'OnboardingAlreadyCompleted', HttpStatus.CONFLICT);
  }
}

export class AdRewardOfferNotFoundException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardOfferNotFound, 'AdRewardOfferNotFound', HttpStatus.NOT_FOUND);
  }
}

export class AdRewardDailyLimitExceededException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardDailyLimitExceeded, 'AdRewardDailyLimitExceeded', HttpStatus.CONFLICT);
  }
}

export class AdRewardClaimNotFoundException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardClaimNotFound, 'AdRewardClaimNotFound', HttpStatus.NOT_FOUND);
  }
}

export class AdRewardClaimExpiredException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardClaimExpired, 'AdRewardClaimExpired', HttpStatus.CONFLICT);
  }
}

export class AdRewardClaimRejectedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardClaimRejected, 'AdRewardClaimRejected', HttpStatus.CONFLICT);
  }
}

export class AdRewardNotVerifiedException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardNotVerified, 'AdRewardNotVerified', HttpStatus.CONFLICT);
  }
}

export class AdRewardSsvInvalidSignatureException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.AdRewardSsvInvalidSignature, 'AdRewardSsvInvalidSignature', HttpStatus.BAD_REQUEST);
  }
}

/** `reason` is for server logs only; the response body keeps the common five fields. */
export class AdRewardSsvRejectedException extends BaseException {
  constructor(readonly reason: string) {
    super(ErrorCodeEnum.AdRewardSsvRejected, 'AdRewardSsvRejected', HttpStatus.CONFLICT);
  }
}

/** A user under 14 (KST) without GRANTED guardian consent tried a paid feature (purchase or ad reward). */
export class GuardianConsentRequiredException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.GuardianConsentRequired, 'GuardianConsentRequired', HttpStatus.FORBIDDEN);
  }
}

/** A MEMBER without a finished onboarding (no birth date yet) tried a paid feature. */
export class OnboardingRequiredException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.OnboardingRequired, 'OnboardingRequired', HttpStatus.FORBIDDEN);
  }
}
