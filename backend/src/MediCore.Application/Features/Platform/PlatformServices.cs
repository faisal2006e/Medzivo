using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Json;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Platform;

/// <summary>Plans (docs/21 §5): no deletion — a plan in use stops being offered instead.</summary>
public sealed class PlanService(IPlatformDbContext db, IPlatformAudit audit, IClinicDirectory directory)
{
    public async Task<IReadOnlyList<PlanDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var plans = await db.Plans.AsNoTracking().OrderBy(p => p.SortOrder).ThenBy(p => p.Name).ToListAsync(cancellationToken);
        var counts = await db.Clinics.AsNoTracking().GroupBy(s => s.PlanId).Select(g => new { PlanId = g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.PlanId, g => g.Count, cancellationToken);
        return plans.Select(p => ToDto(p, counts.GetValueOrDefault(p.Id))).ToList();
    }

    public async Task<PlanDto> CreateAsync(PlanRequest request, CancellationToken cancellationToken = default)
    {
        await EnsureUniqueNameAsync(request.Name, null, cancellationToken);
        var order = await db.Plans.AnyAsync(cancellationToken) ? await db.Plans.MaxAsync(p => p.SortOrder, cancellationToken) + 1 : 1;
        var plan = new Plan(request.Name, decimal.Round(request.MonthlyPrice, 4), request.MaxBranches, request.MaxDoctors, request.MaxUsers, request.Description, request.IsActive, order);
        db.Plans.Add(plan);
        await db.SaveChangesAsync(cancellationToken);
        audit.Log(PlatformAuditActions.PlanCreated, details: new { plan.Id, plan.Name, plan.MonthlyPrice });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(plan, 0);
    }

    public async Task<PlanDto> UpdateAsync(int id, PlanRequest request, CancellationToken cancellationToken = default)
    {
        var plan = await db.Plans.SingleOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw NotFoundException.For("Plan", id);
        db.Entry(plan).Property(nameof(Plan.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        await EnsureUniqueNameAsync(request.Name, id, cancellationToken);
        var before = new { plan.Name, plan.MonthlyPrice, plan.MaxBranches, plan.MaxDoctors, plan.MaxUsers, plan.IsActive };
        plan.Update(request.Name, decimal.Round(request.MonthlyPrice, 4), request.MaxBranches, request.MaxDoctors, request.MaxUsers, request.Description, request.IsActive);
        audit.Log(PlatformAuditActions.PlanUpdated, details: new { plan.Id, before, after = new { plan.Name, plan.MonthlyPrice, plan.MaxBranches, plan.MaxDoctors, plan.MaxUsers, plan.IsActive } });
        await db.SaveChangesAsync(cancellationToken);

        // Its clinics' limits changed with it.
        foreach (var code in await db.Clinics.AsNoTracking().Where(s => s.PlanId == id).Select(s => s.Code).ToListAsync(cancellationToken))
        {
            directory.Forget(code);
        }

        return ToDto(plan, await db.Clinics.CountAsync(s => s.PlanId == id, cancellationToken));
    }

    private async Task EnsureUniqueNameAsync(string name, int? exceptId, CancellationToken cancellationToken)
    {
        var trimmed = name.Trim();
        if (await db.Plans.AnyAsync(p => p.Name == trimmed && p.Id != exceptId, cancellationToken))
        {
            throw ConflictException.Duplicate("name", "Another plan has this name.");
        }
    }

    private static PlanDto ToDto(Plan plan, int clinicCount) =>
        new(plan.Id, plan.Name, plan.MonthlyPrice, plan.MaxBranches, plan.MaxDoctors, plan.MaxUsers, plan.Description, plan.IsActive, clinicCount, RowVersions.Encode(plan.RowVersion));
}

/// <summary>The people who run MediCore (docs/21 §6).</summary>
public sealed class PlatformUserService(
    IPlatformDbContext db,
    IPasswordHasher hasher,
    IPlatformSessions sessions,
    IPlatformAudit audit,
    ICurrentPlatformUser current,
    TimeProvider time,
    IOptions<AuthenticatorOptions> authenticators)
{
    public static PlatformUserDto ToDto(PlatformUser user) =>
        new(user.Id, user.Email, user.FullName, user.IsActive, user.MustChangePassword, user.HasAuthenticator, user.LastLoginAt, user.CreatedAt);

    public async Task<IReadOnlyList<PlatformUserDto>> ListAsync(CancellationToken cancellationToken = default) =>
        (await db.PlatformUsers.AsNoTracking().OrderBy(u => u.Email).ToListAsync(cancellationToken)).Select(ToDto).ToList();

    public async Task<PlatformUserWithPassword> CreateAsync(NewPlatformUserRequest request, CancellationToken cancellationToken = default)
    {
        var email = PlatformUser.NormalizeEmail(request.Email);
        if (await db.PlatformUsers.AnyAsync(u => u.Email == email, cancellationToken))
        {
            throw ConflictException.Duplicate("email", "A platform user has this email already.");
        }

        var password = OneTimePasswords.New();
        var user = new PlatformUser(email, request.FullName, hasher.Hash(password), mustChangePassword: true, time.GetUtcNow().UtcDateTime);
        db.PlatformUsers.Add(user);
        await db.SaveChangesAsync(cancellationToken);
        audit.Log(PlatformAuditActions.UserCreated, details: new { user.Id, user.Email, user.FullName });
        await db.SaveChangesAsync(cancellationToken);
        return new PlatformUserWithPassword(ToDto(user), password);
    }

    public async Task<PlatformUserDto> DeactivateAsync(int id, CancellationToken cancellationToken = default)
    {
        if (id == current.UserId)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "You cannot deactivate yourself.");
        }

        var user = await TrackedAsync(id, cancellationToken);
        if (user.IsActive && await db.PlatformUsers.CountAsync(u => u.IsActive, cancellationToken) <= 1)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "The last active platform user cannot be deactivated.");
        }

        user.Deactivate();
        await RevokeAllAsync(user.Id, RefreshTokenRevocationReasons.UserDeactivated, cancellationToken);
        audit.Log(PlatformAuditActions.UserDeactivated, details: new { user.Id, user.Email });
        await db.SaveChangesAsync(cancellationToken);
        sessions.Forget(user.Id);
        return ToDto(user);
    }

    public async Task<PlatformUserDto> ActivateAsync(int id, CancellationToken cancellationToken = default)
    {
        var user = await TrackedAsync(id, cancellationToken);
        user.Activate();
        audit.Log(PlatformAuditActions.UserActivated, details: new { user.Id, user.Email });
        await db.SaveChangesAsync(cancellationToken);
        sessions.Forget(user.Id);
        return ToDto(user);
    }

    public async Task<PlatformUserWithPassword> ResetPasswordAsync(int id, CancellationToken cancellationToken = default)
    {
        var user = await TrackedAsync(id, cancellationToken);
        var password = OneTimePasswords.New();
        user.SetPassword(hasher.Hash(password), mustChangePassword: true);
        await RevokeAllAsync(user.Id, RefreshTokenRevocationReasons.PasswordChanged, cancellationToken);
        audit.Log(PlatformAuditActions.UserPasswordReset, details: new { user.Id, user.Email });
        await db.SaveChangesAsync(cancellationToken);
        sessions.Forget(user.Id);
        return new PlatformUserWithPassword(ToDto(user), password);
    }

    public async Task<PlatformUserDto> ResetAuthenticatorAsync(int id, CancellationToken cancellationToken = default)
    {
        authenticators.Value.EnsureEnabled();
        var user = await TrackedAsync(id, cancellationToken);
        user.ResetAuthenticator();
        await RevokeAllAsync(user.Id, RefreshTokenRevocationReasons.SecurityStampChanged, cancellationToken);
        audit.Log(PlatformAuditActions.UserAuthenticatorReset, details: new { user.Id, user.Email });
        await db.SaveChangesAsync(cancellationToken);
        sessions.Forget(user.Id);
        return ToDto(user);
    }

    private async Task RevokeAllAsync(int userId, string reason, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow().UtcDateTime;
        await db.PlatformRefreshTokens
            .Where(t => t.UserId == userId && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason), cancellationToken);
    }

    private async Task<PlatformUser> TrackedAsync(int id, CancellationToken cancellationToken) =>
        await db.PlatformUsers.SingleOrDefaultAsync(u => u.Id == id, cancellationToken) ?? throw NotFoundException.For("Platform user", id);
}

/// <summary>The dashboard, the activity log and the platform's settings (docs/21 §3, §7).</summary>
public sealed class PlatformOverviewService(IPlatformDbContext db, IPlatformAudit audit, IOptions<PlatformOptions> options, TimeProvider time)
{
    private const int MaxPageSize = 100;

    public static AuditEntryDto ToDto(PlatformAuditEntry entry) =>
        new(entry.Id, entry.At, entry.UserEmail, entry.Action, entry.ClinicId, entry.ClinicCode,
            entry.Details is null ? null : JsonSerializer.Deserialize<JsonElement>(entry.Details, MediCoreJson.Default));

    public async Task<PlatformDashboardDto> DashboardAsync(CancellationToken cancellationToken = default)
    {
        var settings = await SettingsEntityAsync(cancellationToken);
        var today = PlatformClock.Today(time);
        var byStatus = await db.Clinics.AsNoTracking().GroupBy(s => s.Status).Select(g => new { Status = g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Status, g => g.Count, cancellationToken);
        int Count(ClinicStatus status) => byStatus.GetValueOrDefault(status);
        var counts = new ClinicCounts(byStatus.Values.Sum(), Count(ClinicStatus.Trial), Count(ClinicStatus.Active), Count(ClinicStatus.PastDue), Count(ClinicStatus.ReadOnly), Count(ClinicStatus.Suspended), Count(ClinicStatus.Cancelled));

        // What the paying clinics' plans bring in a month: active, and past due but not yet read-only.
        var revenue = await db.Clinics.AsNoTracking()
            .Where(s => s.Status == ClinicStatus.Active || s.Status == ClinicStatus.PastDue)
            .SumAsync(s => (decimal?)s.Plan.MonthlyPrice, cancellationToken) ?? 0m;

        var soon = today.AddDays(7);
        var withPlan = db.Clinics.AsNoTracking().Include(s => s.Plan);
        var trials = await withPlan.Where(s => s.Status == ClinicStatus.Trial && s.TrialEndsAt <= soon).OrderBy(s => s.TrialEndsAt).Take(20).ToListAsync(cancellationToken);
        var pastDue = await withPlan.Where(s => s.Status == ClinicStatus.PastDue || s.Status == ClinicStatus.ReadOnly).OrderBy(s => s.PastDueSince).Take(20).ToListAsync(cancellationToken);
        var recent = await withPlan.OrderByDescending(s => s.CreatedAt).ThenByDescending(s => s.Id).Take(5).ToListAsync(cancellationToken);
        ClinicListItem Item(Clinic s) => new(s.Id, s.Code, s.Name, options.Value.ClinicAddress(s.Code), s.Status, s.Plan.Name, s.Plan.MonthlyPrice, s.TrialEndsAt, s.PaidUntil, s.ReadOnlyFrom(settings.GraceDays), s.ContactName, s.CreatedAt);

        return new PlatformDashboardDto(counts, revenue, settings.Currency, trials.Select(Item).ToList(), pastDue.Select(Item).ToList(), recent.Select(Item).ToList());
    }

    public async Task<AuditPage> ActivityAsync(int? clinicId, string? action, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);
        page = Math.Max(1, page);
        var query = db.PlatformAudit.AsNoTracking();
        if (clinicId is not null)
        {
            query = query.Where(a => a.ClinicId == clinicId);
        }

        if (!string.IsNullOrWhiteSpace(action))
        {
            query = query.Where(a => a.Action == action.Trim());
        }

        var total = await query.CountAsync(cancellationToken);
        var entries = await query.OrderByDescending(a => a.Id).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(cancellationToken);
        return new AuditPage(entries.Select(ToDto).ToList(), total);
    }

    public async Task<PlatformSettingsDto> SettingsAsync(CancellationToken cancellationToken = default)
    {
        var settings = await SettingsEntityAsync(cancellationToken);
        return new PlatformSettingsDto(settings.Currency, settings.DefaultTrialDays, settings.GraceDays, settings.ClosedClinicContact, settings.SignUpOpen);
    }

    public async Task<PlatformSettingsDto> UpdateSettingsAsync(PlatformSettingsDto request, CancellationToken cancellationToken = default)
    {
        var settings = await db.Settings.OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken);
        if (settings is null)
        {
            settings = new PlatformSettings(request.Currency, request.DefaultTrialDays, request.GraceDays, request.ClosedClinicContact, request.SignUpOpen);
            db.Settings.Add(settings);
        }
        else
        {
            var before = new { settings.Currency, settings.DefaultTrialDays, settings.GraceDays, settings.ClosedClinicContact, settings.SignUpOpen };
            settings.Update(request.Currency, request.DefaultTrialDays, request.GraceDays, request.ClosedClinicContact, request.SignUpOpen);
            audit.Log(PlatformAuditActions.SettingsUpdated, details: new { before, after = new { settings.Currency, settings.DefaultTrialDays, settings.GraceDays, settings.ClosedClinicContact, settings.SignUpOpen } });
        }

        await db.SaveChangesAsync(cancellationToken);
        return await SettingsAsync(cancellationToken);
    }

    private async Task<PlatformSettings> SettingsEntityAsync(CancellationToken cancellationToken) =>
        await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);
}

/// <summary>
/// The hourly status check (docs/20 §7): every open clinic gets the status its dates call for;
/// each change is in the activity log as "system".
/// </summary>
public sealed class ClinicStatusChecker(IPlatformDbContext db, IPlatformAudit audit, IClinicDirectory directory, TimeProvider time)
{
    public async Task<int> RunAsync(CancellationToken cancellationToken = default)
    {
        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);
        var today = PlatformClock.Today(time);
        var now = time.GetUtcNow().UtcDateTime;
        var clinics = await db.Clinics.Where(s => s.Status != ClinicStatus.Suspended && s.Status != ClinicStatus.Cancelled).ToListAsync(cancellationToken);
        var changed = new List<string>();
        foreach (var clinic in clinics)
        {
            var before = clinic.Status;
            if (clinic.Evaluate(today, settings.GraceDays, now))
            {
                audit.Log(PlatformAuditActions.StatusChanged, clinic, new { status = new { before, after = clinic.Status }, clinic.TrialEndsAt, clinic.PaidUntil, clinic.PastDueSince }, userEmail: "system");
                changed.Add(clinic.Code);
            }
        }

        if (changed.Count > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
            changed.ForEach(directory.Forget);
        }

        return changed.Count;
    }
}

/// <summary>What the address of a request is, for the web app to show the right page (docs/21 §1).</summary>
public sealed class HostService(ITenantContext tenant, IOptions<PlatformOptions> options, IOptions<AuthenticatorOptions> authenticators)
{
    public HostDto Get()
    {
        if (!tenant.IsMultiTenant)
        {
            return new HostDto("single", HostKind.Clinic, null, null, authenticators.Value.Enabled);
        }

        var clinic = tenant.Clinic is { } s
            ? new HostClinicDto(s.Code, s.Name, s.Status, s.TrialEndsAt, s.PaidUntil, s.ReadOnlyFrom, s.IsOpen ? null : s.ClosedClinicContact)
            : null;
        return new HostDto("multi", tenant.Kind, options.Value.BaseDomain, clinic, authenticators.Value.Enabled);
    }
}
