using MediCore.Domain.Common;

namespace MediCore.Domain.Identity;

/// <summary>
/// One opaque refresh token. Only its SHA-256 hash is stored. Every use consumes it and issues a
/// successor in the same <see cref="FamilyId"/>; presenting an already-consumed token means it was
/// stolen and replayed, so the whole family is revoked.
/// </summary>
public class RefreshToken : Entity<long>
{
    public const int TokenHashLength = 64;
    public const int IpMaxLength = 45;
    public const int UserAgentMaxLength = 512;
    public const int ReasonMaxLength = 50;

    private RefreshToken()
    {
    }

    public RefreshToken(int userId, string tokenHash, Guid familyId, DateTime createdAt, DateTime expiresAt, string? createdByIp, string? userAgent)
    {
        UserId = userId;
        TokenHash = tokenHash;
        FamilyId = familyId;
        CreatedAt = createdAt;
        ExpiresAt = expiresAt;
        CreatedByIp = Truncate(createdByIp, IpMaxLength);
        UserAgent = Truncate(userAgent, UserAgentMaxLength);
    }

    public int UserId { get; private set; }
    public User User { get; private set; } = null!;
    public string TokenHash { get; private set; } = null!;
    public Guid FamilyId { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
    public string? CreatedByIp { get; private set; }
    public string? UserAgent { get; private set; }
    public DateTime? ConsumedAt { get; private set; }
    public DateTime? RevokedAt { get; private set; }
    public string? RevokedReason { get; private set; }

    public bool IsUsable(DateTime utcNow) => ConsumedAt is null && RevokedAt is null && ExpiresAt > utcNow;

    public void Consume(DateTime utcNow) => ConsumedAt ??= utcNow;

    public void Revoke(DateTime utcNow, string reason)
    {
        if (RevokedAt is not null)
        {
            return;
        }

        RevokedAt = utcNow;
        RevokedReason = Truncate(reason, ReasonMaxLength);
    }

    private static string? Truncate(string? value, int max) =>
        value is null ? null : value.Length <= max ? value : value[..max];
}

public static class RefreshTokenRevocationReasons
{
    public const string Logout = "Logout";
    public const string Reuse = "ReuseDetected";
    public const string PasswordChanged = "PasswordChanged";
    public const string SecurityStampChanged = "SecurityStampChanged";
    public const string UserDeactivated = "UserDeactivated";
    public const string SessionMaxAge = "SessionMaxAge";
    public const string SupportEnded = "SupportEnded";
}
