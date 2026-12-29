using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Platform;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Identity;

/// <summary>
/// Login, refresh-token rotation with reuse detection, logout, /me and change-password.
/// Every auth outcome — success, failure, lockout, replay — is audited (a gap in NSS, closed here).
/// </summary>
public sealed class AuthService(
    IAppDbContext db,
    IPasswordHasher hasher,
    ITokenService tokens,
    ISettingsService settings,
    IPermissionCache permissionCache,
    IUserSessionCache sessionCache,
    ISessionRegistry sessions,
    ICurrentUser currentUser,
    IAuditWriter audit,
    ISupportVisits visits,
    TimeProvider time,
    ITenantContext tenant,
    IAuthenticatorService authenticator,
    IOptions<AuthenticatorOptions> authenticators)
{
    private const string Module = "Auth";
    private const string InvalidCredentialsMessage = "Incorrect username or password.";

    public async Task<AuthResult> LoginAsync(LoginRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var username = request.Username.Trim();
        var user = await db.Users.AsNoTracking().Include(u => u.Role).SingleOrDefaultAsync(u => u.Username == username, cancellationToken);

        if (user is null || user.IsSupport)
        {
            // Same work and the same answer as a wrong password: no user enumeration. MediCore Support
            // has no password at all (docs/27): its visits start in the admin portal, never here.
            hasher.VerifyAgainstDummy(request.Password);
            await AuditAsync(AuditActions.LoginFailed, user?.Id, username, new { reason = user is null ? "UnknownUser" : "SupportAccount" }, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, InvalidCredentialsMessage);
        }

        // Before the password is looked at: a right one must not answer differently from a wrong one
        // while the account is locked, or the guessing could go on through the lock.
        if (user.IsLockedOut(now))
        {
            await AuditAsync(AuditActions.LoginFailed, user.Id, user.Username, new { reason = "LockedOut" }, cancellationToken);
            throw new AuthenticationFailedException(
                ErrorCodes.AccountLocked,
                "This account is temporarily locked after too many failed sign-in attempts.",
                new Dictionary<string, object?> { ["lockoutEndAt"] = user.LockoutEndAt });
        }

        var check = hasher.Verify(request.Password, user.PasswordHash);
        if (check == PasswordCheck.Failed)
        {
            await RecordFailureAsync(user, now, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, InvalidCredentialsMessage);
        }

        if (!user.IsActive)
        {
            await AuditAsync(AuditActions.LoginFailed, user.Id, user.Username, new { reason = "Inactive" }, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.AccountInactive, "This account has been deactivated.");
        }

        if (authenticators.Value.Enabled && user.TotpSecret is { } secret)
        {
            if (string.IsNullOrWhiteSpace(request.Code))
            {
                throw new AuthenticationFailedException(ErrorCodes.MfaRequired, "Enter the code your authenticator app shows.");
            }

            // A wrong code counts like a wrong password: six digits must not be there for the guessing.
            if (authenticator.Verify(authenticator.Unprotect(secret), request.Code.Trim(), now, user.LastTotpStep) is not { } matched
                || await db.Users.Where(u => u.Id == user.Id && u.LastTotpStep < matched).ExecuteUpdateAsync(s => s.SetProperty(u => u.LastTotpStep, matched), cancellationToken) == 0)
            {
                await RecordFailureAsync(user, now, cancellationToken);
                throw new AuthenticationFailedException(ErrorCodes.InvalidCode, "That code is not right, or it has been used. Enter the one the app shows now.");
            }
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var rehash = check == PasswordCheck.SuccessRehashNeeded ? hasher.Hash(request.Password) : null;
        await db.Users
            .Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(
                s => s.SetProperty(u => u.FailedLoginCount, 0)
                    .SetProperty(u => u.LockoutEndAt, (DateTime?)null)
                    .SetProperty(u => u.LastLoginAt, now)
                    .SetProperty(u => u.PasswordHash, u => rehash ?? u.PasswordHash),
                cancellationToken);

        var result = await IssueSessionAsync(user, Guid.NewGuid(), now, now, null, SkipsCode(user), cancellationToken);
        audit.Log(new AuditEvent(AuditActions.Login, Module) { EntityName = nameof(User), RecordId = Lookup.Id(user.Id), UserId = user.Id, UserName = user.Username });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<AuthResult> RefreshAsync(string? refreshToken, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "Your session has expired. Please sign in again.");
        }

        var now = time.GetUtcNow().UtcDateTime;
        var hash = tokens.HashRefreshToken(refreshToken);

        int claimed;
        RefreshToken? token;
        var outlived = false;
        var supportOver = false;
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            // An atomic claim, not read-then-write: under two concurrent uses exactly one wins and
            // the other is, correctly, treated as a replay.
            claimed = await db.RefreshTokens
                .Where(t => t.TokenHash == hash && t.ConsumedAt == null && t.RevokedAt == null && t.ExpiresAt > now)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.ConsumedAt, now), cancellationToken);

            token = await db.RefreshTokens.AsNoTracking().SingleOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);
            var user = claimed == 0 || token is null
                ? null
                : await db.Users.AsNoTracking().Include(u => u.Role).SingleOrDefaultAsync(u => u.Id == token.UserId, cancellationToken);

            if (user is { IsActive: true })
            {
                // However often it is refreshed, a sign-in ends after Jwt:SessionMaxDays (ASVS 3.3.2).
                var startedAt = await db.RefreshTokens.AsNoTracking().Where(t => t.FamilyId == token!.FamilyId).MinAsync(t => t.CreatedAt, cancellationToken);
                // One begun without the code its user has ends once codes are asked for again.
                var passwordOnly = PasswordOnlySession.Began(refreshToken);
                outlived = startedAt + tokens.SessionMaxAge <= now || (passwordOnly && authenticators.Value.Enabled);

                // A support visit's sign-in lasts only as long as the visit (docs/27).
                var support = user.IsSupport ? await visits.FindAsync(ClinicId, token!.FamilyId, cancellationToken) : null;
                supportOver = user.IsSupport && support?.StatusAt(now) != SupportSessionStatus.Active;
                if (!outlived && !supportOver)
                {
                    var result = await IssueSessionAsync(user, token!.FamilyId, startedAt, now, support, passwordOnly, cancellationToken);
                    await db.SaveChangesAsync(cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                    return result;
                }
            }

            // Nothing is issued: roll the claim back before deciding what the failure was.
            await transaction.RollbackAsync(cancellationToken);
        }

        if (outlived)
        {
            await RevokeFamilyAsync(token!.FamilyId, now, RefreshTokenRevocationReasons.SessionMaxAge, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "Your session has expired. Please sign in again.");
        }

        if (supportOver)
        {
            await RevokeFamilyAsync(token!.FamilyId, now, RefreshTokenRevocationReasons.SupportEnded, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "This support visit has ended. Start a new one from the admin portal.");
        }

        if (claimed == 1)
        {
            // The token was valid but its user is gone or deactivated.
            await RevokeFamilyAsync(token!.FamilyId, now, RefreshTokenRevocationReasons.UserDeactivated, cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.SessionRevoked, "Your session was signed out. Please sign in again.");
        }

        if (token is null || token.ExpiresAt <= now)
        {
            throw new AuthenticationFailedException(ErrorCodes.SessionExpired, "Your session has expired. Please sign in again.");
        }

        if (token.RevokedAt is null && token.ConsumedAt is not null)
        {
            // A consumed token came back: it was stolen and replayed. Kill the whole family.
            await RevokeFamilyAsync(token.FamilyId, now, RefreshTokenRevocationReasons.Reuse, cancellationToken);
            await AuditAsync(AuditActions.RefreshTokenReuse, token.UserId, null, new { familyId = token.FamilyId }, cancellationToken);
        }

        throw new AuthenticationFailedException(ErrorCodes.SessionRevoked, "Your session was signed out. Please sign in again.");
    }

    public async Task LogoutAsync(string? refreshToken, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return;
        }

        var now = time.GetUtcNow().UtcDateTime;
        var hash = tokens.HashRefreshToken(refreshToken);
        var token = await db.RefreshTokens.AsNoTracking().SingleOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);
        if (token is null)
        {
            return;
        }

        await RevokeFamilyAsync(token.FamilyId, now, RefreshTokenRevocationReasons.Logout, cancellationToken);

        // Support signing out is the end of the visit (docs/27): the clinic's temporary account goes off with it.
        if (await visits.SignedOutAsync(ClinicId, token.FamilyId, cancellationToken) is { } visit)
        {
            var name = SupportAccount.AuditName(visit.StaffEmail);
            var leaveOn = await visits.AnyUnderWayAsync(ClinicId, visit.Id, cancellationToken);
            await SupportAccount.CloseAsync(db, sessionCache, now, token.FamilyId, leaveOn, cancellationToken);
            audit.Log(new AuditEvent(AuditActions.SupportSessionEnded, SupportAccount.Module)
            {
                EntityName = nameof(SupportSession),
                RecordId = visit.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
                UserId = token.UserId,
                UserName = name,
                NewValues = new { staff = visit.StaffName, email = visit.StaffEmail, endedBy = name },
            });
            await AuditAsync(AuditActions.Logout, token.UserId, name, null, cancellationToken);
            return;
        }

        await AuditAsync(AuditActions.Logout, token.UserId, null, null, cancellationToken);
    }

    public async Task<MeDto> GetMeAsync(CancellationToken cancellationToken = default)
    {
        var userId = RequireUserId();
        var user = await db.Users.AsNoTracking().Include(u => u.Role).SingleOrDefaultAsync(u => u.Id == userId, cancellationToken)
            ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Authentication required.");
        var support = user.IsSupport && currentUser.SupportSessionId is { } visit
            ? await visits.FindAsync(ClinicId, visit, cancellationToken)
            : null;
        return await BuildMeAsync(user, support, cancellationToken);
    }

    /// <summary>
    /// Opens a MediCore Support visit from its link (docs/27): the code works once, within two minutes of
    /// the visit being started in the admin portal, and the sign-in it gives ends with the visit.
    ///
    /// <para>
    /// The visit is MediCore's record, in the platform database; the clinic's own support account is made
    /// here, for this visit, and switched off again when it ends.
    /// </para>
    /// </summary>
    public async Task<AuthResult> EnterSupportAsync(SupportEnterRequest request, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var familyId = Guid.NewGuid();
        var support = await visits.ClaimAsync(ClinicId, request.Code, familyId, currentUser.IpAddress, cancellationToken)
            ?? throw new AuthenticationFailedException(ErrorCodes.SupportLinkInvalid, "This support link has been used or is out of date. Start a new visit from the admin portal.");

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var user = await SupportAccount.OpenAsync(db, sessionCache, cancellationToken);
        await db.Users
            .Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.LastLoginAt, now), cancellationToken);
        var account = await db.Users.AsNoTracking().Include(u => u.Role).SingleAsync(u => u.Id == user.Id, cancellationToken);
        var result = await IssueSessionAsync(account, familyId, now, now, support, false, cancellationToken);
        audit.Log(new AuditEvent(AuditActions.SupportSignIn, Module)
        {
            EntityName = nameof(SupportSession),
            RecordId = support.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            UserId = account.Id,
            UserName = SupportAccount.AuditName(support.StaffEmail),
            NewValues = new { staff = support.StaffName, email = support.StaffEmail, reason = support.Reason, endsAt = support.EndsAt },
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        await visits.RecordClinicUserAsync(support.Id, account.Id, cancellationToken);
        return result;
    }

    public async Task<AuthResult> ChangePasswordAsync(ChangePasswordRequest request, CancellationToken cancellationToken = default)
    {
        var userId = RequireUserId();
        var now = time.GetUtcNow().UtcDateTime;
        var user = await db.Users.Include(u => u.Role).SingleOrDefaultAsync(u => u.Id == userId, cancellationToken)
            ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Authentication required.");

        if (user.IsSupport)
        {
            throw new BusinessRuleException(ErrorCodes.SystemRecord, "Medzivo Support has no password: each visit starts from the admin portal.");
        }

        if (hasher.Verify(request.CurrentPassword, user.PasswordHash) == PasswordCheck.Failed)
        {
            throw ValidationFailedException.ForField("currentPassword", "The current password is incorrect.");
        }

        if (string.Equals(request.CurrentPassword, request.NewPassword, StringComparison.Ordinal))
        {
            throw ValidationFailedException.ForField("newPassword", "The new password must be different from the current one.");
        }

        PasswordPolicy.EnsureValid("newPassword", request.NewPassword, await settings.GetAsync<SecuritySettings>(cancellationToken), user.Username);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.SetPassword(hasher.Hash(request.NewPassword), mustChangePassword: false);
        await db.RevokeRefreshTokensAsync(user.Id, now, RefreshTokenRevocationReasons.PasswordChanged, cancellationToken);
        audit.Log(new AuditEvent(AuditActions.PasswordChanged, "Users") { EntityName = nameof(User), RecordId = Lookup.Id(user.Id) });
        var result = await IssueSessionAsync(user, Guid.NewGuid(), now, now, null, SkipsCode(user), cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
        return result;
    }

    /// <summary>Whether this user has an authenticator that this server is not asking for (AuthenticatorOptions).</summary>
    private bool SkipsCode(User user) => user.HasAuthenticator && !authenticators.Value.Enabled;

    private async Task<AuthResult> IssueSessionAsync(User user, Guid familyId, DateTime startedAt, DateTime now, SupportSession? support, bool passwordOnly, CancellationToken cancellationToken)
    {
        var visit = support is null ? null : new SupportTokenInfo(support.Id, support.StaffEmail, support.EndsAt);
        var access = tokens.CreateAccessToken(user, familyId, now, tenant.Clinic?.Code, visit, passwordOnly);
        var refresh = tokens.CreateRefreshToken(now, startedAt, support?.EndsAt, passwordOnly);
        db.RefreshTokens.Add(new RefreshToken(user.Id, refresh.Hash, familyId, now, refresh.ExpiresAt, currentUser.IpAddress, currentUser.UserAgent));
        var me = await BuildMeAsync(user, support, cancellationToken);
        return new AuthResult(new SessionDto(access.Token, access.ExpiresAt, me), refresh);
    }

    /// <summary>Offers a new authenticator; the old one, if any, works until the new one is confirmed.</summary>
    public async Task<MfaSetupDto> OfferAuthenticatorAsync(CancellationToken cancellationToken = default)
    {
        authenticators.Value.EnsureEnabled();
        var user = await OwnAccountAsync(cancellationToken);
        var secret = authenticator.NewSecret();
        user.OfferAuthenticator(authenticator.Protect(secret));
        await db.SaveChangesAsync(cancellationToken);
        return new MfaSetupDto(secret, authenticator.OtpAuthUri(secret, user.Username));
    }

    public async Task EnableAuthenticatorAsync(string code, CancellationToken cancellationToken = default)
    {
        authenticators.Value.EnsureEnabled();
        var user = await OwnAccountAsync(cancellationToken);
        if (user.PendingTotpSecret is null || authenticator.Verify(authenticator.Unprotect(user.PendingTotpSecret), code.Trim(), time.GetUtcNow().UtcDateTime, 0) is not { } step)
        {
            throw ValidationFailedException.ForField("code", "That code is not right. Enter the one the app shows now.");
        }

        user.EnableAuthenticator(step);
        audit.Log(new AuditEvent(AuditActions.AuthenticatorEnabled, Module) { EntityName = nameof(User), RecordId = Lookup.Id(user.Id) });
        await db.SaveChangesAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
    }

    /// <summary>Takes the authenticator off and signs the user out everywhere, here too.</summary>
    public async Task RemoveAuthenticatorAsync(string password, CancellationToken cancellationToken = default)
    {
        authenticators.Value.EnsureEnabled();
        var user = await OwnAccountAsync(cancellationToken);
        if (hasher.Verify(password, user.PasswordHash) == PasswordCheck.Failed)
        {
            throw ValidationFailedException.ForField("password", "The password is incorrect.");
        }

        user.RemoveAuthenticator();
        await db.RevokeRefreshTokensAsync(user.Id, time.GetUtcNow().UtcDateTime, RefreshTokenRevocationReasons.SecurityStampChanged, cancellationToken);
        audit.Log(new AuditEvent(AuditActions.AuthenticatorRemoved, Module) { EntityName = nameof(User), RecordId = Lookup.Id(user.Id) });
        await db.SaveChangesAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
    }

    private async Task<User> OwnAccountAsync(CancellationToken cancellationToken)
    {
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == currentUser.UserId, cancellationToken) ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Please sign in.");
        return user.IsSupport ? throw new ForbiddenException("The support account has no authenticator of its own.") : user;
    }

    private async Task<MeDto> BuildMeAsync(User user, SupportSession? support, CancellationToken cancellationToken)
    {
        var permissions = await permissionCache.GetAsync(user.RoleId, cancellationToken);
        var codes = permissions.IsSuperAdmin
            ? Permissions.All.Select(p => p.Code).ToList()
            : permissions.Codes.Order(StringComparer.Ordinal).ToList();

        var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
        var regional = await settings.GetAsync<RegionalSettings>(cancellationToken);
        var security = await settings.GetAsync<SecuritySettings>(cancellationToken);

        var branches = await db.Branches.AsNoTracking()
            .Where(b => b.IsActive && (user.AllBranches || db.UserBranches.Any(l => l.UserId == user.Id && l.BranchId == b.Id)))
            .OrderByDescending(b => b.IsDefault).ThenBy(b => b.Name).Select(b => new BranchRefDto(b.Id, b.Name, b.IsDefault)).ToListAsync(cancellationToken);
        var doctor = await db.Doctors.AsNoTracking().Where(d => d.UserId == user.Id && d.IsActive).Select(d => new DoctorRefDto(d.Id, d.DisplayName)).FirstOrDefaultAsync(cancellationToken);
        var hasAuthenticator = user.HasAuthenticator || user.IsSupport;

        return new MeDto(
            user.Id,
            user.Username,
            user.FullName,
            user.Email,
            user.EmployeeId,
            new RoleRefDto(user.RoleId, permissions.RoleName, permissions.IsSuperAdmin),
            user.MustChangePassword,
            codes,
            new SettingsSnapshotDto(
                new BusinessSnapshotDto(business.Name, business.LogoPath),
                regional,
                new PasswordPolicyDto(security.PasswordMinLength, security.PasswordRequiresLetter, security.PasswordRequiresDigit)),
            user.AllBranches,
            branches,
            doctor,
            hasAuthenticator,
            authenticators.Value.Enabled && !hasAuthenticator && security.RequireMfaForPrivileged && Privilege.Includes(permissions),
            user.IsSupport,
            user.IsSupport && support is not null
                ? new SupportVisitDto(support.Id, support.StaffName, support.StaffEmail, support.Reason, support.EndsAt)
                : null);
    }

    private async Task RecordFailureAsync(User user, DateTime now, CancellationToken cancellationToken)
    {
        if (user.IsLockedOut(now))
        {
            // Already locked: don't extend the lock, just record the attempt.
            await AuditAsync(AuditActions.LoginFailed, user.Id, user.Username, new { reason = "WrongPassword" }, cancellationToken);
            return;
        }

        var security = await settings.GetAsync<SecuritySettings>(cancellationToken);
        var max = security.MaxFailedLoginAttempts;
        var lockUntil = now.AddMinutes(security.LockoutMinutes);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        // Atomic increment: parallel guesses are all counted (no lost updates, no 409s that would
        // reveal the username exists).
        await db.Users
            .Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(
                s => s.SetProperty(u => u.LockoutEndAt, u => max > 0 && u.FailedLoginCount + 1 >= max ? lockUntil : u.LockoutEndAt)
                    .SetProperty(u => u.FailedLoginCount, u => max > 0 && u.FailedLoginCount + 1 >= max ? 0 : u.FailedLoginCount + 1),
                cancellationToken);

        var lockedNow = await db.Users.AsNoTracking().Where(u => u.Id == user.Id).Select(u => u.LockoutEndAt).SingleAsync(cancellationToken) is { } end && end > now;
        audit.Log(new AuditEvent(AuditActions.LoginFailed, Module) { EntityName = nameof(User), RecordId = Lookup.Id(user.Id), UserId = user.Id, UserName = user.Username, NewValues = new { reason = "WrongPassword" } });
        if (lockedNow)
        {
            audit.Log(new AuditEvent(AuditActions.LockedOut, Module) { EntityName = nameof(User), RecordId = Lookup.Id(user.Id), UserId = user.Id, UserName = user.Username, NewValues = new { lockoutEndAt = lockUntil } });
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    /// <summary>Signs a session out everywhere: its refresh tokens and, from the next request, its access tokens.</summary>
    private async Task RevokeFamilyAsync(Guid familyId, DateTime now, string reason, CancellationToken cancellationToken)
    {
        await db.RefreshTokens
            .Where(t => t.FamilyId == familyId && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason), cancellationToken);
        sessions.Forget(familyId);
    }

    private async Task AuditAsync(string action, int? userId, string? userName, object? details, CancellationToken cancellationToken)
    {
        // Logout and replay detection run without an access token: name the user from their id.
        if (userName is null && userId is not null)
        {
            userName = await db.Users.AsNoTracking().IgnoreQueryFilters().Where(u => u.Id == userId).Select(u => u.Username).SingleOrDefaultAsync(cancellationToken);
        }

        audit.Log(new AuditEvent(action, Module)
        {
            EntityName = nameof(User),
            RecordId = userId is null ? null : Lookup.Id(userId.Value),
            UserId = userId,
            UserName = userName,
            NewValues = details,
        });
        await db.SaveChangesAsync(cancellationToken);
    }

    private int RequireUserId() =>
        currentUser.UserId ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Authentication required.");

    /// <summary>This scope's clinic, as the platform knows it; 0 with one clinic per installation, which has no visits.</summary>
    private int ClinicId => tenant.Clinic?.ClinicId ?? 0;
}
