using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform;

// ── Sign-in (docs/21 §2) ─────────────────────────────────────────────────────

public sealed record PlatformLoginRequest(string Email, string Password);

/// <summary>
/// After the password: either the code step, or — the first time — setting an authenticator up. With the
/// authenticator switched off on this server (AuthenticatorOptions), the session itself.
/// </summary>
public sealed record PlatformLoginStep(string Step, string? ChallengeToken, string? SetupToken, string? Secret, string? OtpauthUri, PlatformSessionDto? Session = null);

/// <summary>The step for the client and, when it signed in, the refresh token for the cookie.</summary>
public sealed record PlatformLoginResult(PlatformLoginStep Step, IssuedRefreshToken? Refresh);

public sealed record PlatformSetupRequest(string SetupToken, string Code);

public sealed record PlatformCodeRequest(string ChallengeToken, string Code);

public sealed record PlatformChangePasswordRequest(string CurrentPassword, string NewPassword);

public sealed record PlatformUserDto(int Id, string Email, string FullName, bool IsActive, bool MustChangePassword, bool HasAuthenticator, DateTime? LastLoginAt, DateTime CreatedAt);

public sealed record PlatformSessionDto(string AccessToken, DateTime ExpiresAt, PlatformUserDto User);

/// <summary>The session for the client, and the refresh token for the cookie.</summary>
public sealed record PlatformAuthResult(PlatformSessionDto Session, IssuedRefreshToken Refresh);

// ── Clinics (docs/21 §4) ───────────────────────────────────────────────────────

public sealed record ClinicLimitsDto(int? Branches, int? Doctors, int? Users);

public sealed record ClinicListItem(
    int Id,
    string Code,
    string Name,
    string Address,
    ClinicStatus Status,
    string PlanName,
    decimal MonthlyPrice,
    DateOnly? TrialEndsAt,
    DateOnly? PaidUntil,
    DateOnly? ReadOnlyFrom,
    string? ContactName,
    DateTime CreatedAt);

public sealed record ClinicDto(
    int Id,
    string Code,
    string Name,
    string Address,
    ClinicStatus Status,
    int PlanId,
    string PlanName,
    decimal MonthlyPrice,
    ClinicLimitsDto Limits,
    ClinicLimitsDto LimitOverrides,
    DateOnly? TrialEndsAt,
    DateOnly? PaidUntil,
    DateOnly? PastDueSince,
    DateOnly? ReadOnlyFrom,
    string? StatusReason,
    string? ContactName,
    string? ContactEmail,
    string? ContactPhone,
    string? Notes,
    string DatabaseName,
    DateTime CreatedAt,
    string RowVersion);

public sealed record ClinicPage(IReadOnlyList<ClinicListItem> Items, int Total);

public sealed record NewClinicRequest(
    string Code,
    string Name,
    int PlanId,
    int? TrialDays,
    string? ContactName,
    string? ContactEmail,
    string? ContactPhone,
    string? Notes);

public sealed record NewClinicResult(ClinicDto Clinic, string Address, string AdminUsername, string OneTimePassword);

/// <summary>The clinic's address, and the Super Admin's username and new one-time password (shown once).</summary>
public sealed record ClinicAdminPasswordReset(string Address, string Username, string OneTimePassword);

public sealed record UpdateClinicRequest(
    string Name,
    int PlanId,
    int? MaxBranches,
    int? MaxDoctors,
    int? MaxUsers,
    string? ContactName,
    string? ContactEmail,
    string? ContactPhone,
    string? Notes,
    string RowVersion);

public sealed record ReasonRequest(string Reason);

/// <summary>Why MediCore Support is going into a clinic (docs/27): the clinic reads it on its list of visits.</summary>
public sealed record SupportSessionRequest(string Reason);

/// <summary>A support visit just started: the link that opens it — once, for two minutes — and when the visit ends.</summary>
public sealed record SupportSessionLink(long Id, string EnterUrl, DateTime LinkExpiresAt, DateTime EndsAt);

public sealed record ExtendTrialRequest(int Days);

public sealed record CodeCheck(bool Available, string? Reason);

public sealed record ClinicUsageDto(
    int Branches,
    int Doctors,
    int Users,
    int Patients,
    int ConsultationsLast30Days,
    DateTime? LastConsultationAt,
    decimal DatabaseSizeMb);

// ── Payments ─────────────────────────────────────────────────────────────────

public sealed record RecordPaymentRequest(decimal Amount, DateOnly PaidOn, PaymentMethod Method, string? Reference, int Months, string? Note);

public sealed record PaymentDto(
    int Id,
    decimal Amount,
    DateOnly PaidOn,
    PaymentMethod Method,
    string? Reference,
    int Months,
    DateOnly PaidUntilAfter,
    string? Note,
    string RecordedBy,
    DateTime RecordedAt,
    DateTime? VoidedAt,
    string? VoidReason);

public sealed record PaymentResult(PaymentDto Payment, ClinicDto Clinic);

// ── Plans (docs/21 §5) ───────────────────────────────────────────────────────

public sealed record PlanDto(
    int Id,
    string Name,
    decimal MonthlyPrice,
    int? MaxBranches,
    int? MaxDoctors,
    int? MaxUsers,
    string? Description,
    bool IsActive,
    int ClinicCount,
    string RowVersion);

public sealed record PlanRequest(
    string Name,
    decimal MonthlyPrice,
    int? MaxBranches,
    int? MaxDoctors,
    int? MaxUsers,
    string? Description,
    bool IsActive,
    string? RowVersion);

// ── Platform users (docs/21 §6) ──────────────────────────────────────────────

public sealed record NewPlatformUserRequest(string Email, string FullName);

public sealed record PlatformUserWithPassword(PlatformUserDto User, string OneTimePassword);

// ── Dashboard, activity, settings (docs/21 §3, §7) ───────────────────────────

public sealed record ClinicCounts(int Total, int Trial, int Active, int PastDue, int ReadOnly, int Suspended, int Cancelled);

public sealed record PlatformDashboardDto(
    ClinicCounts Clinics,
    decimal MonthlyRevenue,
    string Currency,
    IReadOnlyList<ClinicListItem> TrialsEnding,
    IReadOnlyList<ClinicListItem> PastDue,
    IReadOnlyList<ClinicListItem> Recent);

public sealed record AuditEntryDto(long Id, DateTime At, string User, string Action, int? ClinicId, string? ClinicCode, object? Details);

public sealed record AuditPage(IReadOnlyList<AuditEntryDto> Items, int Total);

public sealed record PlatformSettingsDto(
    string Currency,
    int DefaultTrialDays,
    int GraceDays,
    string? ClosedClinicContact,
    /// <summary>Whether anyone may sign up on the website.</summary>
    bool SignUpOpen = false);

// ── The public host (docs/21 §1) ─────────────────────────────────────────────

public sealed record HostClinicDto(
    string Code,
    string Name,
    ClinicStatus Status,
    DateOnly? TrialEndsAt,
    DateOnly? PaidUntil,
    DateOnly? ReadOnlyFrom,
    string? Contact);

/// <param name="Authenticator">Whether sign-in uses an authenticator app here: the web app shows nothing about it otherwise.</param>
public sealed record HostDto(string Mode, HostKind Kind, string? BaseDomain, HostClinicDto? Clinic, bool Authenticator);
