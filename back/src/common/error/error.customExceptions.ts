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

export class InvalidPointIncreaseException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.InvalidPointIncrease, 'InvalidPointIncrease', HttpStatus.BAD_REQUEST);
  }
}

export class PointBalanceOverflowException extends BaseException {
  constructor() {
    super(ErrorCodeEnum.PointBalanceOverflow, 'PointBalanceOverflow', HttpStatus.BAD_REQUEST);
  }
}

export class PointIdempotencyConflictException extends BaseException {
  constructor() {
    super(
      ErrorCodeEnum.PointIdempotencyConflict,
      'PointIdempotencyConflict',
      HttpStatus.CONFLICT,
    );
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
