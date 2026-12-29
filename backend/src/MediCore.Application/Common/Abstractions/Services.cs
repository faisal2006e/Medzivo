using MediCore.Domain.Identity;
using MediCore.Domain.Settings;

namespace MediCore.Application.Common.Abstractions;

/// <summary>The caller of the current request (or the system, for background work).</summary>
public interface ICurrentUser
{
    int? UserId { get; }
    string? UserName { get; }
    bool IsAuthenticated { get; }
    string? IpAddress { get; }
    string? UserAgent { get; }
    string? CorrelationId { get; }

    /// <summary>The MediCore Support visit the caller is signed in on (docs/27); null for everyone else.</summary>
    long? SupportSessionId => null;
}

/// <summary>
/// Converts UTC instants to the business's calendar. Documents carry a <c>BusinessDate</c>
/// computed from the configured time zone, and daily reports group by it, never by UTC day.
/// </summary>
public interface IBusinessClock
{
    DateTime UtcNow { get; }
    Task<DateOnly> TodayAsync(CancellationToken cancellationToken = default);
    Task<TimeZoneInfo> TimeZoneAsync(CancellationToken cancellationToken = default);
    Task<DateOnly> ToBusinessDateAsync(DateTime utc, CancellationToken cancellationToken = default);
}

public enum PasswordCheck
{
    Failed,
    Success,
    SuccessRehashNeeded,
}

public interface IPasswordHasher
{
    string Hash(string password);

    PasswordCheck Verify(string password, string encodedHash);

    /// <summary>
    /// Burns the same CPU/memory as a real verification, so a login for an unknown username takes
    /// as long as one for a known username (no user enumeration by timing).
    /// </summary>
    void VerifyAgainstDummy(string password);
}

public sealed record AccessToken(string Token, DateTime ExpiresAt);

public sealed record IssuedRefreshToken(string Token, string Hash, DateTime ExpiresAt);

/// <summary>What the tokens of a MediCore Support visit carry (docs/27): the visit, who is on it, and when it ends.</summary>
public sealed record SupportTokenInfo(long SupportSessionId, string StaffEmail, DateTime EndsAt);

public interface ITokenService
{
    /// <summary>How long refreshing may keep one sign-in alive before its user signs in again (ASVS 3.3.2).</summary>
    TimeSpan SessionMaxAge { get; }

    /// <summary>
    /// An access token for <paramref name="user"/> in session <paramref name="sessionId"/> — the refresh-token
    /// family — naming its <paramref name="clinic"/> when there are many (docs/20 §4), and the MediCore Support
    /// visit it belongs to, if any (docs/27), which it never outlives. <paramref name="passwordOnly"/> marks it
    /// (PasswordOnlySession).
    /// </summary>
    AccessToken CreateAccessToken(User user, Guid sessionId, DateTime utcNow, string? clinic = null, SupportTokenInfo? support = null, bool passwordOnly = false);

    /// <summary>
    /// The next refresh token of a session that began at <paramref name="sessionStartedAt"/>; it never outlives
    /// <see cref="SessionMaxAge"/>, nor <paramref name="notAfter"/> when given (the end of a support visit).
    /// </summary>
    IssuedRefreshToken CreateRefreshToken(DateTime utcNow, DateTime sessionStartedAt, DateTime? notAfter = null, bool passwordOnly = false);

    string HashRefreshToken(string token);
}

/// <summary>
/// Whether a session — one sign-in, that is one refresh-token family — is still signed in. Checked on
/// every authenticated request, so signing out ends the session's access token at once (ASVS 3.3.1).
/// </summary>
public interface ISessionRegistry
{
    Task<bool> IsActiveAsync(Guid sessionId, CancellationToken cancellationToken = default);

    /// <summary>Drops what is remembered about the session once its tokens have been revoked.</summary>
    void Forget(Guid sessionId);
}

/// <summary>The effective permissions of one role. Super Admin short-circuits every check.</summary>
public sealed record RolePermissionSet(int RoleId, string RoleName, bool IsSuperAdmin, IReadOnlySet<string> Codes)
{
    public bool Has(string code) => IsSuperAdmin || Codes.Contains(code);

    public bool HasAny(IEnumerable<string> codes) => IsSuperAdmin || codes.Any(Codes.Contains);
}

/// <summary>Role → permission set, cached in memory and invalidated whenever a role changes.</summary>
public interface IPermissionCache
{
    Task<RolePermissionSet> GetAsync(int roleId, CancellationToken cancellationToken = default);

    void Invalidate(int roleId);
}

/// <summary>What the API checks on every authenticated request (cached briefly, invalidated on change).</summary>
public sealed record UserSessionState(int UserId, string UserName, int RoleId, bool IsActive, string SecurityStamp, bool MustChangePassword)
{
    public bool AllBranches { get; init; }

    public bool HasAuthenticator { get; init; }

    public IReadOnlyList<int> BranchIds { get; init; } = [];

    public IReadOnlyList<EmergencyGrant> Emergencies { get; init; } = [];
}

public interface IUserSessionCache
{
    Task<UserSessionState?> GetAsync(int userId, CancellationToken cancellationToken = default);

    void Invalidate(int userId);
}

/// <summary>The current caller's effective permissions (empty for anonymous callers).</summary>
public interface ICurrentPermissions
{
    Task<RolePermissionSet> GetAsync(CancellationToken cancellationToken = default);
}

/// <summary>Explicit business events for the audit log (entity diffs are written automatically).</summary>
public sealed record AuditEvent(string Action, string Module)
{
    public string? EntityName { get; init; }
    public string? RecordId { get; init; }
    public object? OldValues { get; init; }
    public object? NewValues { get; init; }

    /// <summary>Overrides the current user, e.g. for a failed login where nobody is signed in yet.</summary>
    public int? UserId { get; init; }

    public string? UserName { get; init; }
}

public interface IAuditWriter
{
    /// <summary>Stages an audit row; it is saved by the next SaveChanges, in the same transaction as the change.</summary>
    void Log(AuditEvent auditEvent);
}

public interface IDocumentNumberGenerator
{
    /// <summary>
    /// Allocates the next number for <paramref name="type"/>. Must run inside the transaction that
    /// saves the document, so a rollback returns the number and the sequence stays gap-free.
    /// </summary>
    Task<string> NextAsync(SequenceKind type, CancellationToken cancellationToken = default);

    /// <summary>Allocates <paramref name="count"/> consecutive numbers in one statement (imports); same transaction rule.</summary>
    Task<IReadOnlyList<string>> NextBlockAsync(SequenceKind type, int count, CancellationToken cancellationToken = default);
}

public interface ISettingsService
{
    Task<T> GetAsync<T>(CancellationToken cancellationToken = default)
        where T : class, ISettingsGroup, new();

    void Invalidate();
}
