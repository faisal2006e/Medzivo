using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Platform;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Platform;

/// <summary>
/// Signing in to the admin portal (docs/20 §8, docs/21 §2): password, then a code from an
/// authenticator app — set up at the first sign-in — or the password alone while the authenticator is
/// switched off on this server (AuthenticatorOptions). Refresh-token rotation with replay detection,
/// lockout and auditing work as in the clinics (AuthService).
/// </summary>
public sealed class PlatformAuthService(
    IPlatformDbContext db,
    IPasswordHasher hasher,
    IPlatformTokenService tokens,
    IAuthenticatorService authenticator,
    IPlatformSessions sessions,
    IPlatformAudit audit,
    ICurrentPlatformUser current,
    TimeProvider time,
    IOptions<AuthenticatorOptions> authenticators)
{
    public const int MaxFailedAttempts = 5;
    public const int LockoutMinutes = 15;
    public const string SetupStep = "setup";
    public const string CodeStep = "code";
    public const string SignedInStep = "signedIn";

    /// <summary>Platform users can close any clinic: a longer password than a clinic's default.</summary>
    public static readonly SecuritySettings PasswordRules = new() { PasswordMinLength = 12, PasswordRequiresLetter = true, PasswordRequiresDigit = true };

    private const string InvalidCredentialsMessage = "Incorrect email or password.";
    private const string StepExpiredMessage = "This sign-in has expired. Please start again.";

    public async Task<PlatformLoginResult> LoginAsync(PlatformLoginRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var email = PlatformUser.NormalizeEmail(request.Email);
        var user = await db.PlatformUsers.SingleOrDefaultAsync(u => u.Email == email, cancellationToken);
        if (user is null)
        {
            // Same work and the same answer as a wrong password: no enumeration.
            hasher.VerifyAgainstDummy(request.Password);
            audit.Log(PlatformAuditActions.SignInFailed, details: new { email, reason = "UnknownUser" }, userEmail: email);
            await db.SaveChangesAsync(cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, InvalidCredentialsMessage);
        }

        // Before the password is looked at: a right one must not answer differently from a wrong one
        // while the account is locked, or the guessing could go on through the lock.
        if (user.IsLockedOut(now))
        {
            await FailAsync(user, "LockedOut", now, cancellationToken);
            EnsureCanSignIn(user, now);
        }

        var check = hasher.Verify(request.Password, user.PasswordHash);
        if (check == PasswordCheck.Failed)
        {
            await FailAsync(user, "WrongPassword", now, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, InvalidCredentialsMessage);
        }

        EnsureCanSignIn(user, now);
        if (check == PasswordCheck.SuccessRehashNeeded)
        {
            user.SetPasswordHashOnly(hasher.Hash(request.Password));
        }

        if (!authenticators.Value.Enabled)
        {
            var result = await SignInAsync(user, now, cancellationToken);
            return new PlatformLoginResult(new PlatformLoginStep(SignedInStep, null, null, null, null, result.Session), result.Refresh);
        }

        if (!user.HasAuthenticator)
        {
            var secret = authenticator.NewSecret();
            user.OfferAuthenticator(authenticator.Protect(secret));
            await db.SaveChangesAsync(cancellationToken);
            return new PlatformLoginResult(new PlatformLoginStep(SetupStep, null, tokens.CreateStepToken(user, SetupStep, now), secret, authenticator.OtpAuthUri(secret, user.Email)), null);
        }

        await db.SaveChangesAsync(cancellationToken);
        return new PlatformLoginResult(new PlatformLoginStep(CodeStep, tokens.CreateStepToken(user, CodeStep, now), null, null, null), null);
    }

    /// <summary>The first code from a newly set-up app switches the authenticator on and signs in.</summary>
    public async Task<PlatformAuthResult> SetupAsync(PlatformSetupRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var user = await StepUserAsync(request.SetupToken, SetupStep, now, cancellationToken);
        if (user.PendingTotpSecret is null)
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, StepExpiredMessage);
        }

        if (authenticator.Verify(authenticator.Unprotect(user.PendingTotpSecret), request.Code, now, 0) is not { } step)
        {
            await FailAsync(user, "WrongCode", now, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCode, "That code is not right. Enter the one the app shows now.");
        }

        user.EnableAuthenticator(step, now);
        audit.Log(PlatformAuditActions.AuthenticatorEnabled, userId: user.Id, userEmail: user.Email);
        return await SignInAsync(user, now, cancellationToken);
    }

    public async Task<PlatformAuthResult> CodeAsync(PlatformCodeRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var user = await StepUserAsync(request.ChallengeToken, CodeStep, now, cancellationToken);
        if (user.TotpSecret is null)
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, StepExpiredMessage);
        }

        if (authenticator.Verify(authenticator.Unprotect(user.TotpSecret), request.Code, now, user.LastTotpStep) is not { } step)
        {
            await FailAsync(user, "WrongCode", now, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCode, "That code is not right, or it has been used. Enter the one the app shows now.");
        }

        user.AcceptCode(step);
        return await SignInAsync(user, now, cancellationToken);
    }

    public async Task<PlatformAuthResult> RefreshAsync(string? refreshToken, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "Your session has expired. Please sign in again.");
        }

        var now = time.GetUtcNow().UtcDateTime;
        var hash = tokens.HashRefreshToken(refreshToken);
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            // An atomic claim: of two concurrent uses exactly one wins; the other is a replay.
            var claimed = await db.PlatformRefreshTokens
                .Where(t => t.TokenHash == hash && t.ConsumedAt == null && t.RevokedAt == null && t.ExpiresAt > now)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.ConsumedAt, now), cancellationToken);
            var token = await db.PlatformRefreshTokens.AsNoTracking().SingleOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);

            if (claimed == 1 && token is not null)
            {
                var user = await db.PlatformUsers.SingleOrDefaultAsync(u => u.Id == token.UserId, cancellationToken);
                var startedAt = await db.PlatformRefreshTokens.AsNoTracking().Where(t => t.FamilyId == token.FamilyId).MinAsync(t => t.CreatedAt, cancellationToken);
                var passwordOnly = PasswordOnlySession.Began(refreshToken);
                var signedInFully = !authenticators.Value.Enabled || (user is { HasAuthenticator: true } && !passwordOnly);
                if (user is { IsActive: true } && signedInFully && startedAt + tokens.SessionMaxAge > now)
                {
                    var result = Issue(user, token.FamilyId, startedAt, now, passwordOnly);
                    await db.SaveChangesAsync(cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                    return result;
                }

                await transaction.RollbackAsync(cancellationToken);
                await RevokeFamilyAsync(token.UserId, token.FamilyId, now, RefreshTokenRevocationReasons.SessionMaxAge, cancellationToken);
                throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "Your session has expired. Please sign in again.");
            }

            await transaction.RollbackAsync(cancellationToken);
            if (token is { RevokedAt: null, ConsumedAt: not null } && token.ExpiresAt > now)
            {
                // A consumed token came back: stolen and replayed. The whole session goes.
                await RevokeFamilyAsync(token.UserId, token.FamilyId, now, RefreshTokenRevocationReasons.Reuse, cancellationToken);
                audit.Log(PlatformAuditActions.RefreshTokenReuse, userId: token.UserId, userEmail: "unknown", details: new { familyId = token.FamilyId });
                await db.SaveChangesAsync(cancellationToken);
            }
        }

        throw new AuthenticationFailedException(ErrorCodes.SessionRevoked, "Your session was signed out. Please sign in again.");
    }

    public async Task LogoutAsync(string? refreshToken, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return;
        }

        var hash = tokens.HashRefreshToken(refreshToken);
        var token = await db.PlatformRefreshTokens.AsNoTracking().SingleOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);
        if (token is null)
        {
            return;
        }

        var now = time.GetUtcNow().UtcDateTime;
        await RevokeFamilyAsync(token.UserId, token.FamilyId, now, RefreshTokenRevocationReasons.Logout, cancellationToken);
        var email = await db.PlatformUsers.Where(u => u.Id == token.UserId).Select(u => u.Email).SingleOrDefaultAsync(cancellationToken);
        audit.Log(PlatformAuditActions.SignedOut, userId: token.UserId, userEmail: email ?? "unknown");
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task<PlatformUserDto> MeAsync(CancellationToken cancellationToken = default)
    {
        var user = await CurrentUserAsync(cancellationToken);
        return PlatformUserService.ToDto(user);
    }

    public async Task<PlatformAuthResult> ChangePasswordAsync(PlatformChangePasswordRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var user = await CurrentUserAsync(cancellationToken);
        if (hasher.Verify(request.CurrentPassword, user.PasswordHash) == PasswordCheck.Failed)
        {
            throw ValidationFailedException.ForField("currentPassword", "The current password is incorrect.");
        }

        if (string.Equals(request.CurrentPassword, request.NewPassword, StringComparison.Ordinal))
        {
            throw ValidationFailedException.ForField("newPassword", "The new password must be different from the current one.");
        }

        PasswordPolicy.EnsureValid("newPassword", request.NewPassword, PasswordRules, user.Email.Split('@')[0]);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.SetPassword(hasher.Hash(request.NewPassword), mustChangePassword: false);
        await db.PlatformRefreshTokens
            .Where(t => t.UserId == user.Id && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, RefreshTokenRevocationReasons.PasswordChanged), cancellationToken);
        audit.Log(PlatformAuditActions.PasswordChanged, userId: user.Id, userEmail: user.Email);
        var result = Issue(user, Guid.NewGuid(), now, now, passwordOnly: !authenticators.Value.Enabled);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessions.Forget(user.Id);
        return result;
    }

    private async Task<PlatformAuthResult> SignInAsync(PlatformUser user, DateTime now, CancellationToken cancellationToken)
    {
        user.RecordSignIn(now);
        var result = Issue(user, Guid.NewGuid(), now, now, passwordOnly: !authenticators.Value.Enabled);
        audit.Log(PlatformAuditActions.SignedIn, userId: user.Id, userEmail: user.Email);
        await db.SaveChangesAsync(cancellationToken);
        sessions.Forget(user.Id);
        return result;
    }

    private PlatformAuthResult Issue(PlatformUser user, Guid familyId, DateTime startedAt, DateTime now, bool passwordOnly)
    {
        var access = tokens.CreateAccessToken(user, familyId, now, passwordOnly);
        var refresh = tokens.CreateRefreshToken(now, startedAt, passwordOnly);
        db.PlatformRefreshTokens.Add(new PlatformRefreshToken(user.Id, refresh.Hash, familyId, now, refresh.ExpiresAt, current.IpAddress));
        return new PlatformAuthResult(new PlatformSessionDto(access.Token, access.ExpiresAt, PlatformUserService.ToDto(user)), refresh);
    }

    private async Task<PlatformUser> StepUserAsync(string stepToken, string purpose, DateTime now, CancellationToken cancellationToken)
    {
        if (tokens.ReadStepToken(stepToken, purpose) is not { } step)
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, StepExpiredMessage);
        }

        var user = await db.PlatformUsers.SingleOrDefaultAsync(u => u.Id == step.UserId, cancellationToken);
        if (user is null || !string.Equals(user.SecurityStamp, step.Stamp, StringComparison.Ordinal))
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, StepExpiredMessage);
        }

        EnsureCanSignIn(user, now);
        return user;
    }

    private static void EnsureCanSignIn(PlatformUser user, DateTime now)
    {
        if (user.IsLockedOut(now))
        {
            throw new AuthenticationFailedException(
                ErrorCodes.AccountLocked,
                "This account is temporarily locked after too many failed sign-in attempts.",
                new Dictionary<string, object?> { ["lockoutEndAt"] = user.LockoutEndAt });
        }

        if (!user.IsActive)
        {
            throw new AuthenticationFailedException(ErrorCodes.AccountInactive, "This account has been deactivated.");
        }
    }

    private async Task FailAsync(PlatformUser user, string reason, DateTime now, CancellationToken cancellationToken)
    {
        var wasLocked = user.IsLockedOut(now);
        user.RecordFailure(now, MaxFailedAttempts, LockoutMinutes);
        audit.Log(PlatformAuditActions.SignInFailed, userId: user.Id, userEmail: user.Email, details: new { reason });
        if (!wasLocked && user.IsLockedOut(now))
        {
            audit.Log(PlatformAuditActions.LockedOut, userId: user.Id, userEmail: user.Email, details: new { lockoutEndAt = user.LockoutEndAt });
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task RevokeFamilyAsync(int userId, Guid familyId, DateTime now, string reason, CancellationToken cancellationToken)
    {
        await db.PlatformRefreshTokens
            .Where(t => t.FamilyId == familyId && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason), cancellationToken);
        sessions.Forget(userId, familyId);
    }

    private async Task<PlatformUser> CurrentUserAsync(CancellationToken cancellationToken) =>
        current.UserId is { } id && await db.PlatformUsers.SingleOrDefaultAsync(u => u.Id == id, cancellationToken) is { } user
            ? user
            : throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Authentication required.");
}
