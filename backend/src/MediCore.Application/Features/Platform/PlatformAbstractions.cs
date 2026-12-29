using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform;

/// <summary>The platform user of the current request (docs/20 §8).</summary>
public interface ICurrentPlatformUser
{
    int? UserId { get; }

    string? Email { get; }

    string? IpAddress { get; }
}

/// <summary>Tokens of the admin portal: their own audience, never accepted by a clinic.</summary>
public interface IPlatformTokenService
{
    TimeSpan SessionMaxAge { get; }

    /// <summary><paramref name="passwordOnly"/> marks it (PasswordOnlySession).</summary>
    AccessToken CreateAccessToken(PlatformUser user, Guid sessionId, DateTime utcNow, bool passwordOnly);

    IssuedRefreshToken CreateRefreshToken(DateTime utcNow, DateTime sessionStartedAt, bool passwordOnly);

    string HashRefreshToken(string token);

    /// <summary>A 5-minute token for one sign-in step (<c>setup</c> or <c>code</c>), bound to the user's security stamp.</summary>
    string CreateStepToken(PlatformUser user, string purpose, DateTime utcNow);

    /// <summary>The user id and stamp of a valid step token for <paramref name="purpose"/>; null for anything else.</summary>
    (int UserId, string Stamp)? ReadStepToken(string token, string purpose);
}

/// <summary>Authenticator apps (TOTP, RFC 6238): 6 digits, 30-second steps, one step of drift either way.</summary>
public interface IAuthenticatorService
{
    /// <summary>A new random secret, in Base32 as the apps take it.</summary>
    string NewSecret();

    /// <summary>The secret encrypted for the database.</summary>
    string Protect(string secret);

    string Unprotect(string protectedSecret);

    /// <summary>The time step <paramref name="code"/> belongs to, if it is right now and newer than <paramref name="lastStep"/>; null otherwise.</summary>
    long? Verify(string secret, string code, DateTime utcNow, long lastStep);

    /// <summary>The <c>otpauth://</c> address the QR code carries.</summary>
    string OtpAuthUri(string secret, string accountName);
}

/// <summary>Writes the platform audit log; entries are saved with the next SaveChanges.</summary>
public interface IPlatformAudit
{
    void Log(string action, Clinic? clinic = null, object? details = null, int? userId = null, string? userEmail = null);
}

/// <summary>What the API checks on every request of a platform user (cached briefly).</summary>
public sealed record PlatformUserState(int UserId, string Email, bool IsActive, string SecurityStamp, bool MustChangePassword);

public interface IPlatformSessions
{
    Task<PlatformUserState?> GetUserAsync(int userId, CancellationToken cancellationToken = default);

    Task<bool> IsSessionActiveAsync(Guid sessionId, CancellationToken cancellationToken = default);

    void Forget(int userId, Guid? sessionId = null);
}
