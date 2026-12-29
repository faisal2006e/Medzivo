using MediCore.Domain.Common;

namespace MediCore.Domain.Audit;

/// <summary>
/// Append-only (marker I). Written in the same transaction as the change it records, either by
/// the EF interceptor (entity diffs) or explicitly for business events (login, void, …).
/// </summary>
public class AuditLog : Entity<long>
{
    public const int UserNameMaxLength = 100;
    public const int ActionMaxLength = 50;
    public const int ModuleMaxLength = 50;
    public const int EntityNameMaxLength = 100;
    public const int RecordIdMaxLength = 64;
    public const int IpMaxLength = 45;
    public const int UserAgentMaxLength = 512;
    public const int CorrelationIdMaxLength = 64;

    private AuditLog()
    {
    }

    public AuditLog(
        DateTime timestamp,
        int? userId,
        string? userName,
        string action,
        string module,
        string? entityName,
        string? recordId,
        string? oldValues,
        string? newValues,
        string? ipAddress,
        string? userAgent,
        string? correlationId)
    {
        Timestamp = timestamp;
        UserId = userId;
        UserName = Truncate(userName, UserNameMaxLength);
        Action = Truncate(action, ActionMaxLength)!;
        Module = Truncate(module, ModuleMaxLength)!;
        EntityName = Truncate(entityName, EntityNameMaxLength);
        RecordId = Truncate(recordId, RecordIdMaxLength);
        OldValues = oldValues;
        NewValues = newValues;
        IpAddress = Truncate(ipAddress, IpMaxLength);
        UserAgent = Truncate(userAgent, UserAgentMaxLength);
        CorrelationId = Truncate(correlationId, CorrelationIdMaxLength);
    }

    public DateTime Timestamp { get; private set; }
    public int? UserId { get; private set; }
    public string? UserName { get; private set; }
    public string Action { get; private set; } = null!;
    public string Module { get; private set; } = null!;
    public string? EntityName { get; private set; }
    public string? RecordId { get; private set; }
    public string? OldValues { get; private set; }
    public string? NewValues { get; private set; }
    public string? IpAddress { get; private set; }
    public string? UserAgent { get; private set; }
    public string? CorrelationId { get; private set; }

    /// <summary>Lets the interceptor fill in a database-generated key after the insert.</summary>
    public void SetRecordId(string recordId) => RecordId = Truncate(recordId, RecordIdMaxLength);

    private static string? Truncate(string? value, int max) =>
        value is null ? null : value.Length <= max ? value : value[..max];
}

/// <summary>Action names on audit rows. Entity diffs use Created/Updated/Deleted; the rest are business events.</summary>
public static class AuditActions
{
    public const string Created = "Created";
    public const string Updated = "Updated";
    public const string Deleted = "Deleted";

    public const string Login = "Login";
    public const string LoginFailed = "LoginFailed";
    public const string LockedOut = "LockedOut";
    public const string Logout = "Logout";
    public const string RefreshTokenReuse = "RefreshTokenReuse";
    public const string PasswordChanged = "PasswordChanged";
    public const string PasswordReset = "PasswordReset";
    public const string AuthenticatorEnabled = "AuthenticatorEnabled";
    public const string AuthenticatorRemoved = "AuthenticatorRemoved";
    public const string BranchesChanged = "BranchesChanged";
    public const string PermissionChanged = "PermissionChanged";
    public const string RoleChanged = "RoleChanged";
    public const string Activated = "Activated";
    public const string Deactivated = "Deactivated";
    public const string SettingsChanged = "SettingsChanged";
    public const string GridDefaultsChanged = "GridDefaultsChanged";
    public const string ReportRun = "ReportRun";
    public const string ReportExported = "ReportExported";

    // MediCore Support (docs/27): a visit started from the admin portal, entered, and ended.
    public const string SupportSessionStarted = "SupportSessionStarted";
    public const string SupportSignIn = "SupportSignIn";
    public const string SupportSessionEnded = "SupportSessionEnded";
}
