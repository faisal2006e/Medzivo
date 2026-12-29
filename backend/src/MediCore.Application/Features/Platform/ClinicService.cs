using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Platform;

/// <summary>The admin portal's clinics (docs/20 §6–§7, docs/21 §4): create, change, close, pay.</summary>
public sealed class ClinicService(
    IPlatformDbContext db,
    IClinicProvisioner provisioner,
    ISupportVisits visits,
    IClinicDirectory directory,
    IPlatformAudit audit,
    ICurrentPlatformUser current,
    IOptions<PlatformOptions> options,
    TimeProvider time)
{
    public const string AdminUsername = "admin";
    private const int MaxPageSize = 100;

    private PlatformOptions Options => options.Value;

    public async Task<ClinicPage> ListAsync(string? search, ClinicStatus? status, int? planId, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);
        page = Math.Max(1, page);
        var query = db.Clinics.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var text = search.Trim();
            query = query.Where(s => s.Code.Contains(text) || s.Name.Contains(text) || (s.ContactName != null && s.ContactName.Contains(text)) || (s.ContactEmail != null && s.ContactEmail.Contains(text)));
        }

        if (status is not null)
        {
            query = query.Where(s => s.Status == status);
        }

        if (planId is not null)
        {
            query = query.Where(s => s.PlanId == planId);
        }

        var total = await query.CountAsync(cancellationToken);
        var clinics = await query.Include(s => s.Plan).OrderByDescending(s => s.CreatedAt).ThenByDescending(s => s.Id)
            .Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(cancellationToken);
        var grace = (await SettingsAsync(cancellationToken)).GraceDays;
        return new ClinicPage(clinics.Select(s => ToListItem(s, grace)).ToList(), total);
    }

    public async Task<CodeCheck> CheckCodeAsync(string? code, CancellationToken cancellationToken = default)
    {
        var normalized = ClinicCode.Normalize(code);
        if (ClinicCode.Problem(normalized) is { } problem)
        {
            return new CodeCheck(false, problem);
        }

        if (await db.Clinics.AnyAsync(s => s.Code == normalized, cancellationToken))
        {
            return new CodeCheck(false, "Another clinic has this address.");
        }

        return await provisioner.DatabaseExistsAsync(Options.DatabaseNameFor(normalized), cancellationToken)
            ? new CodeCheck(false, "A database for this code is already on the server.")
            : new CodeCheck(true, null);
    }

    public async Task<ClinicDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Clinic", id);
        return ToDto(clinic, (await SettingsAsync(cancellationToken)).GraceDays);
    }

    /// <summary>
    /// The clinic's database is created, migrated and seeded first; the clinic is recorded only once
    /// it is ready, and the database is dropped again if recording it fails (docs/20 §6).
    /// </summary>
    public async Task<NewClinicResult> CreateAsync(NewClinicRequest request, CancellationToken cancellationToken = default)
    {
        var code = ClinicCode.Normalize(request.Code);
        if (ClinicCode.Problem(code) is { } problem)
        {
            if (ClinicCode.Reserved.Contains(code))
            {
                throw new ConflictException(ErrorCodes.ClinicCodeTaken, problem, fields: new Dictionary<string, string[]> { ["code"] = [problem] });
            }

            throw ValidationFailedException.ForField("code", problem);
        }

        if (await db.Clinics.AnyAsync(s => s.Code == code, cancellationToken))
        {
            throw new ConflictException(ErrorCodes.ClinicCodeTaken, "Another clinic has this address.", fields: new Dictionary<string, string[]> { ["code"] = ["Another clinic has this address."] });
        }

        var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.PlanId && p.IsActive, cancellationToken)
            ?? throw ValidationFailedException.ForField("planId", "Choose a plan that is on offer.");
        var databaseName = Options.DatabaseNameFor(code);
        if (await provisioner.DatabaseExistsAsync(databaseName, cancellationToken))
        {
            throw new ConflictException(ErrorCodes.ClinicCodeTaken, "A database for this code is already on the server.", fields: new Dictionary<string, string[]> { ["code"] = ["A database for this code is already on the server."] });
        }

        var settings = await SettingsAsync(cancellationToken);
        var now = time.GetUtcNow().UtcDateTime;
        var today = PlatformClock.Today(time);
        var trialDays = request.TrialDays ?? settings.DefaultTrialDays;
        var clinic = new Clinic(code, request.Name, databaseName, plan.Id, today.AddDays(trialDays - 1), request.ContactName, request.ContactEmail, request.ContactPhone, request.Notes, now, current.UserId);
        clinic.Evaluate(today, settings.GraceDays, now);

        var oneTimePassword = await provisioner.CreateAsync(ToTenant(clinic, plan, settings), clinic.Name, cancellationToken);
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            db.Clinics.Add(clinic);
            await db.SaveChangesAsync(cancellationToken);
            audit.Log(PlatformAuditActions.ClinicCreated, clinic, new { clinic.Name, plan = plan.Name, clinic.TrialEndsAt, status = clinic.Status });
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch
        {
            await provisioner.DropAsync(databaseName, CancellationToken.None);
            throw;
        }

        // Whoever tried the address before it existed cached a miss for half a minute (docs/29 §2).
        directory.Forget(code);
        return new NewClinicResult(await GetAsync(clinic.Id, cancellationToken), Options.ClinicAddress(code), AdminUsername, oneTimePassword);
    }

    public async Task<ClinicDto> UpdateAsync(int id, UpdateClinicRequest request, CancellationToken cancellationToken = default)
    {
        var clinic = await TrackedAsync(id, cancellationToken);
        db.Entry(clinic).Property(nameof(Clinic.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        var before = Snapshot(clinic);
        if (request.PlanId != clinic.PlanId)
        {
            _ = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.PlanId && p.IsActive, cancellationToken)
                ?? throw ValidationFailedException.ForField("planId", "Choose a plan that is on offer.");
            clinic.ChangePlan(request.PlanId);
        }

        clinic.Rename(request.Name);
        clinic.OverrideLimits(request.MaxBranches, request.MaxDoctors, request.MaxUsers);
        clinic.UpdateContact(request.ContactName, request.ContactEmail, request.ContactPhone, request.Notes);
        audit.Log(PlatformAuditActions.ClinicUpdated, clinic, new { before, after = Snapshot(clinic) });
        await SaveAsync(clinic, cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public Task<ClinicDto> SuspendAsync(int id, string reason, CancellationToken cancellationToken = default) =>
        ChangeStatusAsync(id, PlatformAuditActions.ClinicSuspended, (clinic, _, now) => clinic.Suspend(reason, now), new { reason }, cancellationToken);

    public Task<ClinicDto> CancelAsync(int id, string reason, CancellationToken cancellationToken = default) =>
        ChangeStatusAsync(id, PlatformAuditActions.ClinicCancelled, (clinic, _, now) => clinic.Cancel(reason, now), new { reason }, cancellationToken);

    public Task<ClinicDto> ResumeAsync(int id, CancellationToken cancellationToken = default) =>
        ChangeStatusAsync(id, PlatformAuditActions.ClinicResumed, (clinic, grace, now) => clinic.Resume(PlatformClock.Today(time), grace, now), null, cancellationToken);

    public Task<ClinicDto> ExtendTrialAsync(int id, int days, CancellationToken cancellationToken = default) =>
        ChangeStatusAsync(id, PlatformAuditActions.TrialExtended, (clinic, grace, now) => clinic.ExtendTrial(days, PlatformClock.Today(time), grace, now), new { days }, cancellationToken);

    public async Task<ClinicUsageDto> UsageAsync(int id, CancellationToken cancellationToken = default)
    {
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Clinic", id);
        var usage = await provisioner.ReadUsageAsync(ToTenant(clinic, clinic.Plan, await SettingsAsync(cancellationToken)), cancellationToken);
        return new ClinicUsageDto(usage.Branches, usage.Doctors, usage.Users, usage.Patients, usage.ConsultationsLast30Days, usage.LastConsultationAt, usage.DatabaseSizeMb);
    }

    /// <summary>
    /// A way back in for a clinic's owner who cannot sign in (docs/20 §8): the clinic's Super Admin gets a
    /// one-time password, shown once, to replace at the next sign-in. Recorded in both audit logs.
    /// </summary>
    public async Task<ClinicAdminPasswordReset> ResetAdminPasswordAsync(int id, CancellationToken cancellationToken = default)
    {
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Clinic", id);
        var reset = await provisioner.ResetSuperAdminPasswordAsync(ToTenant(clinic, clinic.Plan, await SettingsAsync(cancellationToken)), current.Email ?? "system", cancellationToken);
        audit.Log(PlatformAuditActions.ClinicAdminPasswordReset, clinic, new { username = reset.Username });
        await db.SaveChangesAsync(cancellationToken);
        return new ClinicAdminPasswordReset(Options.ClinicAddress(clinic.Code), reset.Username, reset.OneTimePassword);
    }

    // ── MediCore Support (docs/27) ────────────────────────────────────────────

    /// <summary>
    /// Starts a support visit to an open clinic, as the platform user asking, for the reason they give.
    /// The link it returns signs its opener in as the clinic's MediCore Support account — once, within
    /// two minutes — for an hour at most. Recorded in both audit logs.
    /// </summary>
    public async Task<SupportSessionLink> StartSupportSessionAsync(int id, string reason, CancellationToken cancellationToken = default)
    {
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Clinic", id);
        if (clinic.Status is ClinicStatus.Suspended or ClinicStatus.Cancelled)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This clinic is closed, to support too. Resume it first.");
        }

        var staff = await db.PlatformUsers.AsNoTracking()
            .Where(u => u.Id == current.UserId)
            .Select(u => new SupportStaff(u.Id, u.Email, u.FullName))
            .SingleOrDefaultAsync(cancellationToken)
            ?? throw new ForbiddenException("Only a platform user can start a support visit.");
        var why = reason.Trim();
        var started = await visits.StartAsync(clinic.Id, staff, why, cancellationToken);
        audit.Log(PlatformAuditActions.SupportSessionStarted, clinic, new { visit = started.Id, reason = why, endsAt = started.EndsAt });
        await db.SaveChangesAsync(cancellationToken);
        return new SupportSessionLink(started.Id, $"{Options.ClinicAddress(clinic.Code)}/support#code={started.Code}", started.CodeExpiresAt, started.EndsAt);
    }

    public async Task<IReadOnlyList<SupportSessionDto>> SupportSessionsAsync(int id, CancellationToken cancellationToken = default)
    {
        _ = await db.Clinics.AsNoTracking().AnyAsync(s => s.Id == id, cancellationToken) ? true : throw NotFoundException.For("Clinic", id);
        return await visits.ListAsync(id, cancellationToken);
    }

    public async Task<SupportSessionDto> EndSupportSessionAsync(int id, long sessionId, CancellationToken cancellationToken = default)
    {
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Clinic", id);
        var endedBy = $"Medzivo admin portal ({current.Email ?? "system"})";
        var ended = await visits.EndAsync(ToTenant(clinic, clinic.Plan, await SettingsAsync(cancellationToken)), sessionId, endedBy, cancellationToken);
        audit.Log(PlatformAuditActions.SupportSessionEnded, clinic, new { visit = sessionId, staff = ended.StaffEmail });
        await db.SaveChangesAsync(cancellationToken);
        return ended;
    }

    public async Task<IReadOnlyList<AuditEntryDto>> ActivityAsync(int id, CancellationToken cancellationToken = default)
    {
        _ = await db.Clinics.AsNoTracking().AnyAsync(s => s.Id == id, cancellationToken) ? true : throw NotFoundException.For("Clinic", id);
        var entries = await db.PlatformAudit.AsNoTracking().Where(a => a.ClinicId == id).OrderByDescending(a => a.Id).Take(200).ToListAsync(cancellationToken);
        return entries.Select(PlatformOverviewService.ToDto).ToList();
    }

    // ── Payments ─────────────────────────────────────────────────────────────

    public async Task<IReadOnlyList<PaymentDto>> PaymentsAsync(int id, CancellationToken cancellationToken = default)
    {
        _ = await db.Clinics.AsNoTracking().AnyAsync(s => s.Id == id, cancellationToken) ? true : throw NotFoundException.For("Clinic", id);
        var payments = await db.ClinicPayments.AsNoTracking().Where(p => p.ClinicId == id).OrderByDescending(p => p.RecordedAt).ThenByDescending(p => p.Id).ToListAsync(cancellationToken);
        return payments.Select(ToDto).ToList();
    }

    public async Task<PaymentResult> RecordPaymentAsync(int id, RecordPaymentRequest request, CancellationToken cancellationToken = default)
    {
        var clinic = await TrackedAsync(id, cancellationToken);
        var settings = await SettingsAsync(cancellationToken);
        var now = time.GetUtcNow().UtcDateTime;
        var today = PlatformClock.Today(time);
        if (request.PaidOn > today)
        {
            throw ValidationFailedException.ForField("paidOn", "A payment cannot be dated in the future.");
        }

        var statusBefore = clinic.Status;
        var paidUntilBefore = clinic.PaidUntil;
        clinic.ApplyPayment(request.PaidOn, request.Months, today, settings.GraceDays, now);
        var payment = new ClinicPayment(clinic.Id, decimal.Round(request.Amount, 4), request.PaidOn, request.Method, request.Reference, request.Months, request.Note, clinic.PaidUntil!.Value, now, current.UserId, current.Email ?? "system");
        db.ClinicPayments.Add(payment);
        audit.Log(PlatformAuditActions.PaymentRecorded, clinic, new
        {
            amount = payment.Amount,
            months = payment.Months,
            paidUntil = new { before = paidUntilBefore, after = clinic.PaidUntil },
            status = new { before = statusBefore, after = clinic.Status },
        });
        await SaveAsync(clinic, cancellationToken);
        return new PaymentResult(ToDto(payment), await GetAsync(id, cancellationToken));
    }

    public async Task<PaymentResult> VoidPaymentAsync(int id, int paymentId, string reason, CancellationToken cancellationToken = default)
    {
        var clinic = await TrackedAsync(id, cancellationToken);
        var payment = await db.ClinicPayments.SingleOrDefaultAsync(p => p.Id == paymentId && p.ClinicId == id, cancellationToken)
            ?? throw NotFoundException.For("Payment", paymentId);
        var settings = await SettingsAsync(cancellationToken);
        var now = time.GetUtcNow().UtcDateTime;
        var statusBefore = clinic.Status;
        var paidUntilBefore = clinic.PaidUntil;
        payment.Void(reason, now, current.UserId);

        var standing = await db.ClinicPayments.AsNoTracking()
            .Where(p => p.ClinicId == id && p.VoidedAt == null && p.Id != paymentId)
            .OrderBy(p => p.RecordedAt).ThenBy(p => p.Id)
            .Select(p => new { p.PaidOn, p.Months })
            .ToListAsync(cancellationToken);
        clinic.RecalculatePaidUntil(standing.Select(p => (p.PaidOn, p.Months)), PlatformClock.Today(time), settings.GraceDays, now);
        audit.Log(PlatformAuditActions.PaymentVoided, clinic, new
        {
            paymentId,
            reason,
            paidUntil = new { before = paidUntilBefore, after = clinic.PaidUntil },
            status = new { before = statusBefore, after = clinic.Status },
        });
        await SaveAsync(clinic, cancellationToken);
        return new PaymentResult(ToDto(payment), await GetAsync(id, cancellationToken));
    }

    // ── Shared ───────────────────────────────────────────────────────────────

    public static TenantInfo ToTenant(Clinic clinic, Plan plan, PlatformSettings settings) =>
        new(clinic.Id, clinic.Code, clinic.Name, clinic.DatabaseName, clinic.Status, clinic.TrialEndsAt, clinic.PaidUntil, clinic.ReadOnlyFrom(settings.GraceDays), clinic.EffectiveLimits(plan), settings.ClosedClinicContact);

    internal ClinicListItem ToListItem(Clinic clinic, int graceDays) =>
        new(clinic.Id, clinic.Code, clinic.Name, Options.ClinicAddress(clinic.Code), clinic.Status, clinic.Plan.Name, clinic.Plan.MonthlyPrice, clinic.TrialEndsAt, clinic.PaidUntil, clinic.ReadOnlyFrom(graceDays), clinic.ContactName, clinic.CreatedAt);

    private ClinicDto ToDto(Clinic clinic, int graceDays)
    {
        var limits = clinic.EffectiveLimits(clinic.Plan);
        return new ClinicDto(
            clinic.Id,
            clinic.Code,
            clinic.Name,
            Options.ClinicAddress(clinic.Code),
            clinic.Status,
            clinic.PlanId,
            clinic.Plan.Name,
            clinic.Plan.MonthlyPrice,
            new ClinicLimitsDto(limits.Branches, limits.Doctors, limits.Users),
            new ClinicLimitsDto(clinic.MaxBranches, clinic.MaxDoctors, clinic.MaxUsers),
            clinic.TrialEndsAt,
            clinic.PaidUntil,
            clinic.PastDueSince,
            clinic.ReadOnlyFrom(graceDays),
            clinic.StatusReason,
            clinic.ContactName,
            clinic.ContactEmail,
            clinic.ContactPhone,
            clinic.Notes,
            clinic.DatabaseName,
            clinic.CreatedAt,
            RowVersions.Encode(clinic.RowVersion));
    }

    private static PaymentDto ToDto(ClinicPayment payment) =>
        new(payment.Id, payment.Amount, payment.PaidOn, payment.Method, payment.Reference, payment.Months, payment.PaidUntilAfter, payment.Note, payment.RecordedByEmail, payment.RecordedAt, payment.VoidedAt, payment.VoidReason);

    private async Task<ClinicDto> ChangeStatusAsync(int id, string action, Action<Clinic, int, DateTime> change, object? details, CancellationToken cancellationToken)
    {
        var clinic = await TrackedAsync(id, cancellationToken);
        var settings = await SettingsAsync(cancellationToken);
        var before = new { clinic.Status, clinic.TrialEndsAt };
        change(clinic, settings.GraceDays, time.GetUtcNow().UtcDateTime);
        audit.Log(action, clinic, new { details, status = new { before = before.Status, after = clinic.Status }, trialEndsAt = new { before = before.TrialEndsAt, after = clinic.TrialEndsAt } });
        await SaveAsync(clinic, cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    private async Task<Clinic> TrackedAsync(int id, CancellationToken cancellationToken) =>
        await db.Clinics.SingleOrDefaultAsync(s => s.Id == id, cancellationToken) ?? throw NotFoundException.For("Clinic", id);

    /// <summary>Saves, and makes every node see the change within its cache's lifetime — this one at once.</summary>
    private async Task SaveAsync(Clinic clinic, CancellationToken cancellationToken)
    {
        await db.SaveChangesAsync(cancellationToken);
        directory.Forget(clinic.Code);
    }

    private async Task<PlatformSettings> SettingsAsync(CancellationToken cancellationToken) =>
        await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);

    private static object Snapshot(Clinic clinic) => new
    {
        clinic.Name,
        clinic.PlanId,
        clinic.MaxBranches,
        clinic.MaxDoctors,
        clinic.MaxUsers,
        clinic.ContactName,
        clinic.ContactEmail,
        clinic.ContactPhone,
        clinic.Notes,
    };
}
