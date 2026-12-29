using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform.Payments;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform;

/// <summary>A plan as a clinic is offered it: what it costs a month and what it allows.</summary>
public sealed record PlanOfferDto(
    int Id,
    string Name,
    decimal MonthlyPrice,
    int? MaxBranches,
    int? MaxDoctors,
    int? MaxUsers,
    string? Description,
    bool IsCurrent);

/// <summary>A clinic's request to move plan, for the clinic and for the admin portal.</summary>
public sealed record PlanRequestDto(
    long Id,
    int ClinicId,
    string ClinicName,
    int PlanId,
    string PlanName,
    decimal MonthlyPrice,
    string FromPlanName,
    string AskedBy,
    string? Note,
    DateTime AskedAt,
    PlanRequestStatus Status,
    DateTime? DecidedAt,
    string? DecidedBy,
    string? Decision);

/// <summary>What the clinic's Subscription page shows.</summary>
public sealed record ClinicSubscriptionDto(
    string Currency,
    ClinicStatus Status,
    PlanOfferDto Plan,
    ClinicLimitsDto Limits,
    DateOnly? TrialEndsAt,
    DateOnly? PaidUntil,
    DateOnly? ReadOnlyFrom,
    IReadOnlyList<PlanOfferDto> Plans,
    PlanRequestDto? Request,
    IReadOnlyList<PlanRequestDto> History,
    /// <summary>Medzivo's own account to pay into, when it is taking bank transfers.</summary>
    BankAccountDto? BankTransfer,
    /// <summary>What this clinic has said it sent by transfer, newest first.</summary>
    IReadOnlyList<PaymentClaimDto> Transfers,
    string? Contact);

public sealed record ChangePlanRequest(int PlanId, string? Note);

public sealed record ApprovePlanRequest(string? Note);

/// <summary>
/// A clinic's own view of its subscription: the plan it is on, what its dates mean, and the
/// plans it could move to. Moving plan without paying first is a request the admin
/// portal answers — a clinic cannot give itself a bigger plan, and Medzivo's own manual change still wins.
/// </summary>
public sealed class SubscriptionService(
    IPlatformDbContext db,
    IPlatformAudit audit,
    IClinicDirectory directory,
    ITenantContext tenant,
    ICurrentUser currentUser,
    ICurrentPlatformUser current,
    BankTransferService transfers,
    TimeProvider time)
{
    private const int HistorySize = 10;

    /// <summary>The clinic of this request; the endpoints are a clinic's own, so it is always there.</summary>
    private int ClinicId => tenant.Clinic?.ClinicId ?? throw new NotFoundException("No such endpoint.");

    public async Task<ClinicSubscriptionDto> GetAsync(CancellationToken cancellationToken = default)
    {
        var clinicId = ClinicId;
        var clinic = await db.Clinics.AsNoTracking().Include(s => s.Plan).SingleOrDefaultAsync(s => s.Id == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Clinic", clinicId);
        var settings = await SettingsAsync(cancellationToken);
        var plans = await db.Plans.AsNoTracking()
            .Where(p => p.IsActive || p.Id == clinic.PlanId)
            .OrderBy(p => p.SortOrder).ThenBy(p => p.Id)
            .ToListAsync(cancellationToken);
        var requests = await RequestsAsync(clinicId, HistorySize, cancellationToken);
        var limits = clinic.EffectiveLimits(clinic.Plan);

        return new ClinicSubscriptionDto(
            settings.Currency,
            clinic.Status,
            Offer(clinic.Plan, clinic.PlanId),
            new ClinicLimitsDto(limits.Branches, limits.Doctors, limits.Users),
            clinic.TrialEndsAt,
            clinic.PaidUntil,
            clinic.ReadOnlyFrom(settings.GraceDays),
            plans.Select(p => Offer(p, clinic.PlanId)).ToList(),
            requests.FirstOrDefault(r => r.Status == PlanRequestStatus.Pending),
            requests,
            await transfers.AccountAsync(cancellationToken),
            await transfers.MineAsync(cancellationToken),
            settings.ClosedClinicContact);
    }

    /// <summary>
    /// The clinic asks for a plan. One request waits at a time: asking for another takes the first back,
    /// so the portal always sees what the clinic wants now. Allowed while read-only — a clinic that owes
    /// money must be able to ask to move.
    /// </summary>
    public async Task<PlanRequestDto> RequestAsync(ChangePlanRequest request, CancellationToken cancellationToken = default)
    {
        var clinicId = ClinicId;
        var now = time.GetUtcNow().UtcDateTime;
        var clinic = await db.Clinics.AsNoTracking().SingleOrDefaultAsync(s => s.Id == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Clinic", clinicId);
        var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.PlanId && p.IsActive, cancellationToken)
            ?? throw ValidationFailedException.ForField("planId", "Choose a plan that is on offer.");
        if (plan.Id == clinic.PlanId)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This clinic is already on that plan.");
        }

        var asked = new PlanChangeRequest(clinicId, plan.Id, clinic.PlanId, currentUser.UserName ?? "a user", request.Note, now);
        foreach (var waiting in await db.PlanChangeRequests.Where(r => r.ClinicId == clinicId && r.Status == PlanRequestStatus.Pending).ToListAsync(cancellationToken))
        {
            waiting.Withdraw(now, asked.AskedBy);
        }

        db.PlanChangeRequests.Add(asked);
        audit.Log(PlatformAuditActions.PlanRequested, clinic, new { plan = plan.Name, from = clinic.PlanId, asked.Note }, userEmail: $"{clinic.Code}: {asked.AskedBy}");
        await db.SaveChangesAsync(cancellationToken);
        return (await RequestsAsync(clinicId, 1, cancellationToken))[0];
    }

    /// <summary>The clinic takes its request back.</summary>
    public async Task WithdrawAsync(long requestId, CancellationToken cancellationToken = default)
    {
        var clinicId = ClinicId;
        var request = await db.PlanChangeRequests.SingleOrDefaultAsync(r => r.Id == requestId && r.ClinicId == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Plan request", requestId);
        request.Withdraw(time.GetUtcNow().UtcDateTime, currentUser.UserName ?? "a user");
        await db.SaveChangesAsync(cancellationToken);
    }

    // ── The admin portal's side ───────────────────────────────────────────────

    /// <summary>Every clinic's requests still waiting, oldest first: what Medzivo has to answer.</summary>
    public async Task<IReadOnlyList<PlanRequestDto>> WaitingAsync(CancellationToken cancellationToken = default) =>
        await Project(db.PlanChangeRequests.AsNoTracking().Where(r => r.Status == PlanRequestStatus.Pending).OrderBy(r => r.AskedAt)).ToListAsync(cancellationToken);

    public Task<IReadOnlyList<PlanRequestDto>> ForClinicAsync(int clinicId, CancellationToken cancellationToken = default) =>
        RequestsAsync(clinicId, HistorySize, cancellationToken);

    /// <summary>
    /// Medzivo says yes: the clinic moves to the plan at once, with its limits. What it pays is a
    /// payment recorded as ever — approving a plan does not itself take money.
    /// </summary>
    public async Task<PlanRequestDto> ApproveAsync(int clinicId, long requestId, ApprovePlanRequest decision, CancellationToken cancellationToken = default)
    {
        var (clinic, request) = await ForDecisionAsync(clinicId, requestId, cancellationToken);
        var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.PlanId, cancellationToken)
            ?? throw ValidationFailedException.ForField("planId", "That plan no longer exists.");
        var was = clinic.PlanId;
        request.Approve(time.GetUtcNow().UtcDateTime, (current.Email ?? "system"), decision.Note);
        clinic.ChangePlan(plan.Id);
        audit.Log(PlatformAuditActions.PlanRequestApproved, clinic, new { plan = plan.Name, before = was, after = plan.Id, decision.Note });
        await db.SaveChangesAsync(cancellationToken);
        directory.Forget(clinic.Code);
        return (await RequestsAsync(clinicId, HistorySize, cancellationToken)).Single(r => r.Id == requestId);
    }

    /// <summary>Medzivo says no, in words the clinic reads on its Subscription page.</summary>
    public async Task<PlanRequestDto> RefuseAsync(int clinicId, long requestId, string reason, CancellationToken cancellationToken = default)
    {
        var (clinic, request) = await ForDecisionAsync(clinicId, requestId, cancellationToken);
        request.Refuse(time.GetUtcNow().UtcDateTime, (current.Email ?? "system"), reason);
        audit.Log(PlatformAuditActions.PlanRequestRefused, clinic, new { plan = request.PlanId, reason });
        await db.SaveChangesAsync(cancellationToken);
        return (await RequestsAsync(clinicId, HistorySize, cancellationToken)).Single(r => r.Id == requestId);
    }

    // ── Shared ───────────────────────────────────────────────────────────────

    private async Task<(Clinic Clinic, PlanChangeRequest Request)> ForDecisionAsync(int clinicId, long requestId, CancellationToken cancellationToken)
    {
        var clinic = await db.Clinics.SingleOrDefaultAsync(s => s.Id == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Clinic", clinicId);
        var request = await db.PlanChangeRequests.SingleOrDefaultAsync(r => r.Id == requestId && r.ClinicId == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Plan request", requestId);
        return (clinic, request);
    }

    private async Task<IReadOnlyList<PlanRequestDto>> RequestsAsync(int clinicId, int take, CancellationToken cancellationToken) =>
        await Project(db.PlanChangeRequests.AsNoTracking().Where(r => r.ClinicId == clinicId).OrderByDescending(r => r.Id).Take(take)).ToListAsync(cancellationToken);

    private IQueryable<PlanRequestDto> Project(IQueryable<PlanChangeRequest> requests) =>
        from request in requests
        join clinic in db.Clinics.AsNoTracking() on request.ClinicId equals clinic.Id
        join plan in db.Plans.AsNoTracking() on request.PlanId equals plan.Id
        join from_ in db.Plans.AsNoTracking() on request.FromPlanId equals from_.Id
        select new PlanRequestDto(
            request.Id,
            request.ClinicId,
            clinic.Name,
            plan.Id,
            plan.Name,
            plan.MonthlyPrice,
            from_.Name,
            request.AskedBy,
            request.Note,
            request.AskedAt,
            request.Status,
            request.DecidedAt,
            request.DecidedBy,
            request.Decision);

    private static PlanOfferDto Offer(Plan plan, int currentPlanId) =>
        new(plan.Id, plan.Name, plan.MonthlyPrice, plan.MaxBranches, plan.MaxDoctors, plan.MaxUsers, plan.Description, plan.Id == currentPlanId);

    private async Task<PlatformSettings> SettingsAsync(CancellationToken cancellationToken) =>
        await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);
}
