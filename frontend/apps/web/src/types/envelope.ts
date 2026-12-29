/**
 * The response envelope every API endpoint answers with (docs/11 §0).
 *
 * A `204` has no body at all; everything else — success or failure — is this
 * shape, with the real HTTP status also in `statusCode`.
 */
export interface ApiErrorBody {
  /** The closed set of machine-readable codes (`VALIDATION_ERROR`, `UNAUTHORIZED`, …). */
  code: string;
  /** Field-level messages keyed by camelCase request property path (`permissionCodes[2]`). */
  fields?: Record<string, string[]> | null;
  traceId?: string | null;
  /** Structured detail: `lockoutEndAt`, `retryAfterSeconds`, `minLength`, … */
  meta?: Record<string, unknown> | null;
}

export interface ApiEnvelope<T> {
  isSuccess: boolean;
  statusCode: number;
  message: string;
  response: T | null;
  errors: ApiErrorBody | null;
}

/** Error codes the SPA switches on. The server's set is larger; unknown codes are shown by message. */
export const ErrorCode = {
  Validation: 'VALIDATION_ERROR',
  Unauthorized: 'UNAUTHORIZED',
  InvalidCredentials: 'INVALID_CREDENTIALS',
  AccountLocked: 'ACCOUNT_LOCKED',
  AccountInactive: 'ACCOUNT_INACTIVE',
  SessionExpired: 'SESSION_EXPIRED',
  SessionRevoked: 'SESSION_REVOKED',
  /** 401: a Medzivo Support link that has been used, ended or run out (docs/27). */
  SupportLinkInvalid: 'SUPPORT_LINK_INVALID',
  Forbidden: 'FORBIDDEN',
  /** 403 from any permission-guarded endpoint while `mustChangePassword` is true. */
  PasswordChangeRequired: 'PASSWORD_CHANGE_REQUIRED',
  NotFound: 'NOT_FOUND',
  ConcurrencyConflict: 'CONCURRENCY_CONFLICT',
  Duplicate: 'DUPLICATE',
  InvalidState: 'INVALID_STATE',
  PasswordPolicy: 'PASSWORD_POLICY',
  LastSuperAdmin: 'LAST_SUPER_ADMIN',
  SystemRecord: 'SYSTEM_RECORD',
  InUse: 'IN_USE',
  BusinessRuleViolation: 'BUSINESS_RULE_VIOLATION',
  /** 422: a prescription holds something the patient is allergic to; `meta.alerts` says what. */
  AllergyConflict: 'ALLERGY_CONFLICT',
  /** 401 from sign-in: the password is right; now the authenticator's code. */
  MfaRequired: 'MFA_REQUIRED',
  InvalidCode: 'INVALID_CODE',
  /** 403: a privileged account that has not set up its authenticator yet. */
  MfaSetupRequired: 'MFA_SETUP_REQUIRED',
  RateLimited: 'RATE_LIMITED',
  InternalError: 'INTERNAL_ERROR',
  /** Client-side: there was no envelope — the network failed, or something other than the API answered. */
  Network: 'NETWORK',
} as const;

export type KnownErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
