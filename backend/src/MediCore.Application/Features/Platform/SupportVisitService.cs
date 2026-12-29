using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform;

/// <summary>
/// MediCore Support's visits (docs/27), kept in the platform database.
///
/// <para>
/// Starting one writes nothing to the clinic: only when the link is opened does the clinic make its
/// temporary support account, and when the visit ends — signed out, ended by either side, or out of
/// time — the account is switched off again, through the provisioner in the clinic's own scope.
/// </para>
/// </summary>
public sealed class SupportVisitService(IPlatformDbContext db, IClinicProvisioner provisioner, TimeProvider time) : ISupportVisits
{
    private const int ListSize = 50;

    public async Task<StartedSupportSession> StartAsync(int clinicId, SupportStaff staff, string reason, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var code = SupportAccount.NewCode();
        var visit = new SupportSession(clinicId, staff.Id, staff.Email, staff.FullName, reason, SupportAccount.HashCode(code), now);
        db.SupportSessions.Add(visit);
        await db.SaveChangesAsync(cancellationToken);
        return new StartedSupportSession(visit.Id, code, visit.CodeExpiresAt, visit.EndsAt);
    }

    public async Task<IReadOnlyList<SupportSessionDto>> ListAsync(int clinicId, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var visits = await db.SupportSessions.AsNoTracking()
            .Where(v => v.ClinicId == clinicId)
            .OrderByDescending(v => v.Id)
            .Take(ListSize)
            .ToListAsync(cancellationToken);
        return visits.Select(v => SupportAccount.ToDto(v, now)).ToList();
    }

    public async Task<SupportSessionDto> EndAsync(TenantInfo clinic, long visitId, string endedBy, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var visit = await db.SupportSessions.SingleOrDefaultAsync(v => v.Id == visitId && v.ClinicId == clinic.ClinicId, cancellationToken)
            ?? throw NotFoundException.For("Support visit", visitId);

        visit.End(now, endedBy);
        await db.SaveChangesAsync(cancellationToken);
        if (visit.EnteredAt is not null)
        {
            await provisioner.CloseSupportAccessAsync(clinic, await EndOfAsync(visit, endedBy, now, cancellationToken), cancellationToken);
        }

        return SupportAccount.ToDto(visit, now);
    }

    public async Task<SupportSession?> ClaimAsync(int clinicId, string code, Guid sessionId, string? ipAddress, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var hash = SupportAccount.HashCode(code);
        var ip = ipAddress is { Length: > SupportSession.IpMaxLength } address ? address[..SupportSession.IpMaxLength] : ipAddress;

        // An atomic claim, not read-then-write: a link opened twice at once is still one visit.
        var claimed = await db.SupportSessions
            .Where(v => v.ClinicId == clinicId && v.CodeHash == hash && v.EnteredAt == null && v.EndedAt == null && v.CodeExpiresAt > now && v.EndsAt > now)
            .ExecuteUpdateAsync(
                s => s.SetProperty(v => v.EnteredAt, now).SetProperty(v => v.SessionId, sessionId).SetProperty(v => v.EnteredFromIp, ip),
                cancellationToken);
        return claimed == 1
            ? await db.SupportSessions.AsNoTracking().SingleOrDefaultAsync(v => v.ClinicId == clinicId && v.CodeHash == hash, cancellationToken)
            : null;
    }

    public async Task RecordClinicUserAsync(long visitId, int clinicUserId, CancellationToken cancellationToken = default) =>
        await db.SupportSessions.Where(v => v.Id == visitId)
            .ExecuteUpdateAsync(s => s.SetProperty(v => v.ClinicUserId, clinicUserId), cancellationToken);

    public Task<SupportSession?> FindAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default) =>
        db.SupportSessions.AsNoTracking().SingleOrDefaultAsync(v => v.ClinicId == clinicId && v.SessionId == sessionId, cancellationToken);

    public Task<SupportSession?> FindAsync(int clinicId, long visitId, CancellationToken cancellationToken = default) =>
        db.SupportSessions.AsNoTracking().SingleOrDefaultAsync(v => v.ClinicId == clinicId && v.Id == visitId, cancellationToken);

    public async Task<SupportSession?> SignedOutAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var visit = await db.SupportSessions.SingleOrDefaultAsync(v => v.ClinicId == clinicId && v.SessionId == sessionId, cancellationToken);
        if (visit is null || !visit.IsUnderWay(now))
        {
            return null;
        }

        visit.End(now, SupportAccount.AuditName(visit.StaffEmail));
        await db.SaveChangesAsync(cancellationToken);
        return visit;
    }

    /// <summary>
    /// The hourly sweep: a visit nobody ended is over when its hour is up, and the clinic's account goes
    /// off with it. A clinic that cannot be reached is tried again an hour later; the others are done.
    /// </summary>
    public async Task<int> CloseOverdueAsync(CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var overdue = await db.SupportSessions.Where(v => v.EndedAt == null && v.EndsAt <= now).ToListAsync(cancellationToken);
        if (overdue.Count == 0)
        {
            return 0;
        }

        foreach (var visit in overdue)
        {
            visit.EndByTime(now);
        }

        await db.SaveChangesAsync(cancellationToken);

        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);
        var failures = new List<string>();
        foreach (var visit in overdue.Where(v => v.EnteredAt is not null))
        {
            var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == visit.ClinicId, cancellationToken);
            if (clinic is null)
            {
                continue;
            }

            try
            {
                var end = await EndOfAsync(visit, "time", now, cancellationToken);
                await provisioner.CloseSupportAccessAsync(ClinicService.ToTenant(clinic, clinic.Plan, settings), end, cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                failures.Add($"{clinic.Code} ({ex.Message})");
            }
        }

        if (failures.Count > 0)
        {
            throw new InvalidOperationException($"Switching the support account off failed in these clinics: {string.Join(", ", failures)}. The visits are ended.");
        }

        return overdue.Count;
    }

    public Task<bool> AnyUnderWayAsync(int clinicId, long exceptVisitId, CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        return db.SupportSessions.AsNoTracking()
            .AnyAsync(v => v.ClinicId == clinicId && v.Id != exceptVisitId && v.EndedAt == null && v.EnteredAt != null && v.EndsAt > now, cancellationToken);
    }

    /// <summary>What the clinic is told: the sign-in to revoke, and whether anyone else from MediCore is still in.</summary>
    private async Task<SupportVisitEnd> EndOfAsync(SupportSession visit, string endedBy, DateTime now, CancellationToken cancellationToken) =>
        new(
            visit.Id,
            visit.StaffName,
            visit.StaffEmail,
            endedBy,
            visit.SessionId,
            await AnyUnderWayAsync(visit.ClinicId, visit.Id, cancellationToken));
}

/// <summary>
/// With one clinic per installation there is no MediCore, no platform database and no support visits
/// (docs/27): the clinic's own list is empty and a support link opens nothing.
/// </summary>
public sealed class NoSupportVisits : ISupportVisits
{
    public static readonly NoSupportVisits Instance = new();

    public Task<StartedSupportSession> StartAsync(int clinicId, SupportStaff staff, string reason, CancellationToken cancellationToken = default) =>
        throw new NotFoundException("No such endpoint.");

    public Task<IReadOnlyList<SupportSessionDto>> ListAsync(int clinicId, CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyList<SupportSessionDto>>([]);

    public Task<SupportSessionDto> EndAsync(TenantInfo clinic, long visitId, string endedBy, CancellationToken cancellationToken = default) =>
        throw NotFoundException.For("Support visit", visitId);

    public Task<SupportSession?> ClaimAsync(int clinicId, string code, Guid sessionId, string? ipAddress, CancellationToken cancellationToken = default) =>
        Task.FromResult<SupportSession?>(null);

    public Task RecordClinicUserAsync(long visitId, int clinicUserId, CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task<SupportSession?> FindAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default) =>
        Task.FromResult<SupportSession?>(null);

    public Task<SupportSession?> FindAsync(int clinicId, long visitId, CancellationToken cancellationToken = default) =>
        Task.FromResult<SupportSession?>(null);

    public Task<SupportSession?> SignedOutAsync(int clinicId, Guid sessionId, CancellationToken cancellationToken = default) =>
        Task.FromResult<SupportSession?>(null);

    public Task<bool> AnyUnderWayAsync(int clinicId, long exceptVisitId, CancellationToken cancellationToken = default) => Task.FromResult(false);

    public Task<int> CloseOverdueAsync(CancellationToken cancellationToken = default) => Task.FromResult(0);
}
