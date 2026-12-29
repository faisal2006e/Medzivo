using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Settings;

namespace MediCore.Application.Features.Identity;

public sealed record LoginRequest(string Username, string Password, string? Code = null);

public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);

public sealed record RoleRefDto(int Id, string Name, bool IsSuperAdmin);

public sealed record BusinessSnapshotDto(string Name, string? LogoPath);

/// <summary>A new authenticator to scan; it counts once a first code has been entered.</summary>
public sealed record MfaSetupDto(string Secret, string OtpAuthUri);

public sealed record MfaCodeRequest(string Code);

public sealed record MfaRemoveRequest(string Password);

public sealed record BranchRefDto(int Id, string Name, bool IsDefault);

/// <summary>The doctor this user is, if they are one: whose records they sign.</summary>
public sealed record DoctorRefDto(int Id, string Name);

/// <summary>What a new password must be (the Security group), so forms can say so before the server does.</summary>
public sealed record PasswordPolicyDto(int MinLength, bool RequiresLetter, bool RequiresDigit);

/// <summary>How the app writes dates, numbers and money for this business, and its calendar.</summary>
public sealed record SettingsSnapshotDto(BusinessSnapshotDto Business, RegionalSettings Regional, PasswordPolicyDto Password);

/// <summary>
/// What the SPA needs to render for the signed-in user (GET /api/auth/me). On a MediCore Support visit
/// (docs/27) <see cref="Support"/> says who from MediCore is signed in, why, and until when.
/// </summary>
public sealed record MeDto(
    int Id,
    string Username,
    string FullName,
    string? Email,
    int? EmployeeId,
    RoleRefDto Role,
    bool MustChangePassword,
    IReadOnlyList<string> Permissions,
    SettingsSnapshotDto Settings,
    bool AllBranches,
    IReadOnlyList<BranchRefDto> Branches,
    DoctorRefDto? Doctor,
    bool HasAuthenticator,
    bool MustSetUpMfa,
    bool IsSupport = false,
    SupportVisitDto? Support = null);

/// <summary>Returned by login, refresh and change-password. The refresh token travels only as a cookie.</summary>
public sealed record SessionDto(string AccessToken, DateTime ExpiresAt, MeDto User);

/// <summary>A session plus the refresh token the API writes into the HttpOnly cookie.</summary>
public sealed record AuthResult(SessionDto Session, IssuedRefreshToken RefreshToken);
