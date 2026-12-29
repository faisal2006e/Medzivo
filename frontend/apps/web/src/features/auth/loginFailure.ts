import type { TFunction } from 'i18next';
import type { ApiError } from '@/api/client';
import { ErrorCode } from '@/types/envelope';
import { fmt } from '@/utils/format';

export interface LoginFailure {
  message: string;
  detail?: string;
}

/**
 * The words for a failed sign-in: the server's own message (it knows best, and
 * says the same for an unknown user as for a wrong password), plus what its
 * `meta` adds — when a lockout ends, how long to wait after too many attempts.
 */
export function describeLoginFailure(error: ApiError, t: TFunction): LoginFailure {
  switch (error.code) {
    case ErrorCode.InvalidCredentials:
      return { message: error.message || t('auth.errors.invalidCredentials') };
    case ErrorCode.AccountLocked: {
      const until = typeof error.meta?.lockoutEndAt === 'string' ? error.meta.lockoutEndAt : null;
      return {
        message: error.message || t('auth.errors.accountLocked'),
        ...(until ? { detail: t('auth.errors.lockedUntil', { time: fmt().dateTime(until) }) } : {}),
      };
    }
    case ErrorCode.AccountInactive:
      return { message: error.message || t('auth.errors.accountInactive') };
    case ErrorCode.RateLimited: {
      const seconds = retryAfterSeconds(error);
      return {
        message: error.message || t('auth.errors.rateLimited'),
        ...(seconds ? { detail: t('auth.errors.retryAfter', { count: seconds }) } : {}),
      };
    }
    default:
      return { message: error.message || t('auth.errors.generic') };
  }
}

/** `meta.retryAfterSeconds` of a 429, rounded up; null when absent. */
export function retryAfterSeconds(error: ApiError): number | null {
  const seconds = Number(error.meta?.retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}
