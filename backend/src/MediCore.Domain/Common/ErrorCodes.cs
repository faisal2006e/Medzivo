namespace MediCore.Domain.Common;

/// <summary>
/// The closed set of machine-readable error codes returned in <c>errors.code</c>. Clients switch
/// on these, so a code is never renamed or reused for a different meaning.
/// </summary>
public static class ErrorCodes
{
    // 400 — the request itself is malformed or fails validation
    public const string ValidationError = "VALIDATION_ERROR";
    public const string GridColumnNotAllowed = "GRID_COLUMN_NOT_ALLOWED";
    public const string GridOperatorNotAllowed = "GRID_OPERATOR_NOT_ALLOWED";
    public const string GridPageTooLarge = "GRID_PAGE_TOO_LARGE";
    public const string GridNotFound = "GRID_NOT_FOUND";

    // 401 — not authenticated
    public const string Unauthorized = "UNAUTHORIZED";
    public const string InvalidCredentials = "INVALID_CREDENTIALS";
    public const string AccountLocked = "ACCOUNT_LOCKED";
    public const string AccountInactive = "ACCOUNT_INACTIVE";
    public const string SessionExpired = "SESSION_EXPIRED";
    public const string SessionRevoked = "SESSION_REVOKED";
    public const string InvalidCode = "INVALID_CODE";

    /// <summary>The password was right; the authenticator's code is asked for next.</summary>
    public const string MfaRequired = "MFA_REQUIRED";

    /// <summary>The role may only be used with an authenticator, and this account has none yet.</summary>
    public const string MfaSetupRequired = "MFA_SETUP_REQUIRED";
    public const string SupportLinkInvalid = "SUPPORT_LINK_INVALID";

    // 403 — authenticated but not allowed
    public const string Forbidden = "FORBIDDEN";
    public const string PasswordChangeRequired = "PASSWORD_CHANGE_REQUIRED";
    public const string ClinicReadOnly = "CLINIC_READ_ONLY";
    public const string ClinicSuspended = "CLINIC_SUSPENDED";
    public const string ClinicClosed = "CLINIC_CLOSED";

    // 404
    public const string NotFound = "NOT_FOUND";
    public const string ClinicNotFound = "CLINIC_NOT_FOUND";

    // 409 — state or concurrency conflicts
    public const string ConcurrencyConflict = "CONCURRENCY_CONFLICT";
    public const string Duplicate = "DUPLICATE";
    public const string InvalidState = "INVALID_STATE";
    public const string IdempotencyConflict = "IDEMPOTENCY_CONFLICT";
    public const string PlanLimit = "PLAN_LIMIT";
    public const string ClinicCodeTaken = "CLINIC_CODE_TAKEN";

    // 422 — well-formed request that violates a business rule
    public const string BusinessRuleViolation = "BUSINESS_RULE_VIOLATION";
    public const string PasswordPolicy = "PASSWORD_POLICY";
    public const string LastSuperAdmin = "LAST_SUPER_ADMIN";
    public const string SystemRecord = "SYSTEM_RECORD";
    public const string AllergyConflict = "ALLERGY_CONFLICT";
    public const string InUse = "IN_USE";

    // 429
    public const string RateLimited = "RATE_LIMITED";

    // 500
    public const string InternalError = "INTERNAL_ERROR";
}
