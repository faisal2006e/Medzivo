using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Identity;
using MediCore.Domain.Platform;
using FluentValidation;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Identity;

/// <summary>A member of MediCore's staff, as the admin portal knows them.</summary>
public sealed record SupportStaff(int Id, string Email, string FullName);

/// <summary>A visit just started: the code its link carries — handed over once, never stored — and its times.</summary>
public sealed record StartedSupportSession(long Id, string Code, DateTime CodeExpiresAt, DateTime EndsAt);

/// <summary>A MediCore Support visit, as the clinic and the admin portal list it.</summary>
public sealed record SupportSessionDto(
    long Id,
    string StaffName,
    string StaffEmail,
    string Reason,
    SupportSessionStatus Status,
    DateTime CreatedAt,
    DateTime CodeExpiresAt,
    DateTime? EnteredAt,
    DateTime EndsAt,
    DateTime? EndedAt,
    string? EndedBy);

/// <summary>
/// A visit that has just ended, for the clinic it was in: what its audit log records, the sign-in to
/// revoke, and whether the account stays on — another member of MediCore's staff may be in the clinic.
/// </summary>
public sealed record SupportVisitEnd(long VisitId, string StaffName, string StaffEmail, string EndedBy, Guid? SignIn, bool LeaveAccountOn);

/// <summary>On <c>/me</c> while MediCore Support is signed in: who from MediCore, why, and until when.</summary>
public sealed record SupportVisitDto(long SessionId, string StaffName, string StaffEmail, string Reason, DateTime EndsAt);

/// <summary>The code from a support link (<c>POST /api/auth/support</c>).</summary>
public sealed record SupportEnterRequest(string Code);

public sealed class SupportEnterRequestValidator : AbstractValidator<SupportEnterRequest>
{
    public SupportEnterRequestValidator() => RuleFor(x => x.Code).NotEmpty().MaximumLength(100);
}

/// <summary>
/// MediCore Support's visits (docs/27), kept in the platform database: MediCore's own record, which no
/// clinic's database holds. With one clinic per installation there is no platform database and no visits.
/// </summary>
public interface ISupportVisits
{
    /// <summary>Starts a visit from the admin portal; the code is returned once and only its hash is kept.</summary>
    Task<StartedSupportSession> StartAsync(int clinicId, SupportStaff staff, string reason, CancellationToken cancellationToken = default);

    /// <summary>The clinic's latest visits, newest first.</summary>
    Task<IReadOnlyList<SupportSessionDto>> ListAsync(int clinicId, CancellationToken cancellationToken = default);

    /// <summary>Ends a visit and closes support's way into the clinic (the temporary account goes off).</summary>
    Task<SupportSessionDto> EndAsync(TenantInfo clinic, long visitId, string endedBy, CancellationToken cancellationToken = default);

    /// <summary>Claims the link's code for this clinic: however often a link is opened, one visit comes of it.</summary>
    Task<SupportSession?> ClaimAsync(int clinicId, string code, Guid sessionId, string? ipAddress, CancellationToken cancellationToken = default);

    /// <summary>Notes the temporary account the visit signed in on.</summary>
    Task RecordClinicUserAsync(long visitId, int clinicUserId, CancellationToken cancellationToken = default);

    /// <summary>The visit a sign-in belongs to (its refresh-token family), or one by its id.</summary>
    Task<SupportSession?> FindAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default);

    Task<SupportSession?> FindAsync(int clinicId, long visitId, CancellationToken cancellationToken = default);

    /// <summary>Support signed out: ends the visit it was on, and returns it; null when there was none to end.</summary>
    Task<SupportSession?> SignedOutAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default);

    /// <summary>Whether another visit to this clinic is under way right now — support may be in twice.</summary>
    Task<bool> AnyUnderWayAsync(int clinicId, long exceptVisitId, CancellationToken cancellationToken = default);

    /// <summary>Visits whose hour has run out: ended, and the clinics' accounts switched off. Returns how many.</summary>
    Task<int> CloseOverdueAsync(CancellationToken cancellationToken = default);
}

/// <summary>The temporary MediCore Support account of a clinic (docs/27).</summary>
public static class SupportAccount
{
    public const string Module = "Support";

    /// <summary>How the audit log names what support did: the account, and the person from MediCore on it.</summary>
    public static string AuditName(string staffEmail) => $"{User.SupportFullName} ({staffEmail})";

    /// <summary>With many clinics a clinic's own users take no username starting "medicore": nobody passes for MediCore.</summary>
    public static bool IsReservedUsername(string username) =>
        username.Trim().StartsWith("medicore", StringComparison.OrdinalIgnoreCase);

    /// <summary>A link's code: 256 random bits, base64url.</summary>
    public static string NewCode() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static string HashCode(string code) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(code.Trim())));

    /// <summary>
    /// The clinic's support account, for a visit that has just begun: made the first time, and switched
    /// back on — as a Super Admin, under its own name, with a password hash nothing matches — every
    /// time after. Idempotent; saves.
    /// </summary>
    public static async Task<User> OpenAsync(IAppDbContext db, IUserSessionCache sessions, CancellationToken cancellationToken = default)
    {
        var superAdmin = await db.Roles.Where(r => r.IsSystem && r.Name == Role.SuperAdminName).Select(r => r.Id).SingleAsync(cancellationToken);
        var user = await db.Users.SingleOrDefaultAsync(u => u.IsSupport, cancellationToken);
        if (user is null)
        {
            var username = User.SupportUsername;
            for (var n = 2; await db.Users.AnyAsync(u => u.Username == username, cancellationToken); n++)
            {
                username = $"{User.SupportUsername}-{n.ToString(CultureInfo.InvariantCulture)}";
            }

            // Not a hash of anything: it is not even in the hasher's format, so no password verifies against it.
            user = User.NewSupport(username, "!no-password:" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16)), superAdmin);
            db.Users.Add(user);
        }
        else
        {
            user.KeepAsSupport(superAdmin);
        }

        await db.SaveChangesAsync(cancellationToken);
        sessions.Invalidate(user.Id);
        return user;
    }

    /// <summary>
    /// A visit is over: its sign-in is revoked and — unless another visit is still under way, with
    /// someone else from MediCore on the same account — the account is switched off, so between visits
    /// nobody is, or can be, signed in on it. Returns the account, when the clinic has one.
    /// </summary>
    public static async Task<User?> CloseAsync(
        IAppDbContext db,
        IUserSessionCache sessions,
        DateTime utcNow,
        Guid? signIn = null,
        bool leaveOn = false,
        CancellationToken cancellationToken = default)
    {
        var user = await db.Users.SingleOrDefaultAsync(u => u.IsSupport, cancellationToken);
        if (user is null)
        {
            return null;
        }

        var signIns = db.RefreshTokens.Where(t => t.UserId == user.Id && t.RevokedAt == null);
        if (signIn is { } family)
        {
            signIns = signIns.Where(t => t.FamilyId == family);
        }

        await signIns.ExecuteUpdateAsync(
            s => s.SetProperty(t => t.RevokedAt, utcNow).SetProperty(t => t.RevokedReason, RefreshTokenRevocationReasons.SupportEnded),
            cancellationToken);

        if (!leaveOn)
        {
            // Deactivating rotates the security stamp, so an access token of the visit dies on its
            // next request — which is why it waits while another visit is still under way.
            user.Deactivate();
            await db.SaveChangesAsync(cancellationToken);
        }

        sessions.Invalidate(user.Id);
        return user;
    }

    public static SupportSessionDto ToDto(SupportSession visit, DateTime now) =>
        new(
            visit.Id,
            visit.StaffName,
            visit.StaffEmail,
            visit.Reason,
            visit.StatusAt(now),
            visit.CreatedAt,
            visit.CodeExpiresAt,
            visit.EnteredAt,
            visit.EndsAt,
            visit.EndedAt,
            visit.EndedBy);
}
