using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

public enum ClinicStatus
{
    Trial = 0,
    Active = 1,
    PastDue = 2,
    ReadOnly = 3,
    Suspended = 4,
    Cancelled = 5,
}

/// <summary>The most branches, doctors and users a clinic may have; null means no limit.</summary>
public sealed record ClinicLimits(int? Branches, int? Doctors, int? Users)
{
    public static readonly ClinicLimits None = new(null, null, null);
}

/// <summary>
/// A MediCore customer: one clinic, its own address and database (docs/20). Its status follows its
/// dates (docs/20 §7) — <see cref="Evaluate"/> — except <see cref="ClinicStatus.Suspended"/> and
/// <see cref="ClinicStatus.Cancelled"/>, which only a person sets and lifts. All dates are the
/// platform's calendar days; a trial or paid period includes its last day.
/// </summary>
public class Clinic : Entity<int>, IHasRowVersion
{
    public const int NameMaxLength = 100;
    public const int DatabaseNameMaxLength = 128;
    public const int ContactMaxLength = 256;
    public const int NotesMaxLength = 2000;
    public const int ReasonMaxLength = 500;

    private Clinic()
    {
    }

    public Clinic(
        string code,
        string name,
        string databaseName,
        int planId,
        DateOnly trialEndsAt,
        string? contactName,
        string? contactEmail,
        string? contactPhone,
        string? notes,
        DateTime now,
        int? createdBy)
    {
        Code = ClinicCode.Normalize(code);
        Name = name.Trim();
        DatabaseName = databaseName;
        PlanId = planId;
        TrialEndsAt = trialEndsAt;
        Status = ClinicStatus.Trial;
        UpdateContact(contactName, contactEmail, contactPhone, notes);
        CreatedAt = now;
        CreatedBy = createdBy;
        StatusChangedAt = now;
    }

    public string Code { get; private set; } = null!;
    public string Name { get; private set; } = null!;
    public string DatabaseName { get; private set; } = null!;
    public ClinicStatus Status { get; private set; }
    public int PlanId { get; private set; }
    public Plan Plan { get; private set; } = null!;

    /// <summary>The trial's last day.</summary>
    public DateOnly? TrialEndsAt { get; private set; }

    /// <summary>The last day paid for; null until the first payment.</summary>
    public DateOnly? PaidUntil { get; private set; }

    /// <summary>The first unpaid day, while past due or read-only.</summary>
    public DateOnly? PastDueSince { get; private set; }

    /// <summary>Why a person suspended or cancelled the clinic.</summary>
    public string? StatusReason { get; private set; }

    public DateTime StatusChangedAt { get; private set; }

    public int? MaxBranches { get; private set; }
    public int? MaxDoctors { get; private set; }
    public int? MaxUsers { get; private set; }

    public string? ContactName { get; private set; }
    public string? ContactEmail { get; private set; }
    public string? ContactPhone { get; private set; }
    public string? Notes { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public int? CreatedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    /// <summary>Whether the clinic's address opens at all.</summary>
    public bool IsOpen => Status is not (ClinicStatus.Suspended or ClinicStatus.Cancelled);

    public void Rename(string name) => Name = name.Trim();

    public void UpdateContact(string? contactName, string? contactEmail, string? contactPhone, string? notes)
    {
        ContactName = Blank(contactName);
        ContactEmail = Blank(contactEmail)?.ToLowerInvariant();
        ContactPhone = Blank(contactPhone);
        Notes = Blank(notes);
    }

    public void ChangePlan(int planId) => PlanId = planId;

    public void OverrideLimits(int? branches, int? doctors, int? users)
    {
        MaxBranches = branches;
        MaxDoctors = doctors;
        MaxUsers = users;
    }

    /// <summary>The clinic's own limits where set, the plan's otherwise.</summary>
    public ClinicLimits EffectiveLimits(Plan plan) =>
        new(MaxBranches ?? plan.MaxBranches, MaxDoctors ?? plan.MaxDoctors, MaxUsers ?? plan.MaxUsers);

    /// <summary>The day a past-due clinic becomes read-only; null otherwise.</summary>
    public DateOnly? ReadOnlyFrom(int graceDays) =>
        Status == ClinicStatus.PastDue && PastDueSince is { } since ? since.AddDays(graceDays) : null;

    /// <summary>
    /// The status the dates call for: paid → active; in trial → trial; neither → past due from the
    /// first unpaid day, read-only once <paramref name="graceDays"/> have gone by. Suspended and
    /// cancelled clinics stay as they are. Returns whether the status changed.
    /// </summary>
    public bool Evaluate(DateOnly today, int graceDays, DateTime now)
    {
        if (!IsOpen)
        {
            return false;
        }

        ClinicStatus next;
        DateOnly? pastDueSince = null;
        if (PaidUntil is { } paid && paid >= today)
        {
            next = ClinicStatus.Active;
        }
        else if (PaidUntil is null && TrialEndsAt is { } trialEnd && trialEnd >= today)
        {
            next = ClinicStatus.Trial;
        }
        else
        {
            var coveredUntil = Latest(PaidUntil, TrialEndsAt);
            pastDueSince = coveredUntil?.AddDays(1) ?? today;
            next = today >= pastDueSince.Value.AddDays(Math.Max(0, graceDays)) ? ClinicStatus.ReadOnly : ClinicStatus.PastDue;
        }

        PastDueSince = pastDueSince;
        return SetStatus(next, now);
    }

    /// <summary>
    /// A payment of <paramref name="months"/> moves paid-until on: from the day after the last paid
    /// day, else after the trial, else from the payment's date — so time used while past due is
    /// paid for, and a trial is never cut short by paying early.
    /// </summary>
    public DateOnly PaidUntilAfter(DateOnly paidOn, int months) => CoverageStart(PaidUntil, TrialEndsAt, paidOn).AddMonths(months).AddDays(-1);

    public void ApplyPayment(DateOnly paidOn, int months, DateOnly today, int graceDays, DateTime now)
    {
        if (months is < 1 or > ClinicPayment.MaxMonths)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, $"A payment covers 1 to {ClinicPayment.MaxMonths} months.");
        }

        PaidUntil = PaidUntilAfter(paidOn, months);
        Evaluate(today, graceDays, now);
    }

    /// <summary>Paid-until again from the payments still standing, in the order they were recorded (after a void).</summary>
    public void RecalculatePaidUntil(IEnumerable<(DateOnly PaidOn, int Months)> payments, DateOnly today, int graceDays, DateTime now)
    {
        DateOnly? paidUntil = null;
        foreach (var (paidOn, months) in payments)
        {
            paidUntil = CoverageStart(paidUntil, TrialEndsAt, paidOn).AddMonths(months).AddDays(-1);
        }

        PaidUntil = paidUntil;
        Evaluate(today, graceDays, now);
    }

    public void ExtendTrial(int days, DateOnly today, int graceDays, DateTime now)
    {
        if (PaidUntil is not null)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This clinic has paid; a trial only extends before the first payment.");
        }

        if (days is < 1 or > 90)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "A trial extends by 1 to 90 days.");
        }

        var from = TrialEndsAt is { } end && end >= today ? end : today.AddDays(-1);
        TrialEndsAt = from.AddDays(days);
        Evaluate(today, graceDays, now);
    }

    public void Suspend(string reason, DateTime now)
    {
        if (Status == ClinicStatus.Cancelled)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "A cancelled clinic cannot be suspended; resume it first.");
        }

        StatusReason = Reason(reason);
        SetStatus(ClinicStatus.Suspended, now);
    }

    public void Cancel(string reason, DateTime now)
    {
        StatusReason = Reason(reason);
        SetStatus(ClinicStatus.Cancelled, now);
    }

    /// <summary>Opens a suspended or cancelled clinic again, in the status its dates call for.</summary>
    public void Resume(DateOnly today, int graceDays, DateTime now)
    {
        if (IsOpen)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This clinic is not suspended or cancelled.");
        }

        StatusReason = null;
        Status = ClinicStatus.Trial;
        if (!Evaluate(today, graceDays, now))
        {
            StatusChangedAt = now;
        }
    }

    private bool SetStatus(ClinicStatus next, DateTime now)
    {
        if (next == Status)
        {
            return false;
        }

        Status = next;
        StatusChangedAt = now;
        if (next is not (ClinicStatus.PastDue or ClinicStatus.ReadOnly))
        {
            PastDueSince = null;
        }

        return true;
    }

    private static DateOnly CoverageStart(DateOnly? paidUntil, DateOnly? trialEndsAt, DateOnly paidOn) =>
        paidUntil?.AddDays(1) ?? trialEndsAt?.AddDays(1) ?? paidOn;

    private static DateOnly? Latest(DateOnly? a, DateOnly? b) =>
        a is null ? b : b is null ? a : (a.Value > b.Value ? a : b);

    private static string Reason(string reason)
    {
        var trimmed = (reason ?? string.Empty).Trim();
        if (trimmed.Length == 0)
        {
            throw new ValidationFailedException(new Dictionary<string, string[]> { ["reason"] = ["Give a reason."] }, "Give a reason.");
        }

        return trimmed.Length <= ReasonMaxLength ? trimmed : trimmed[..ReasonMaxLength];
    }

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
