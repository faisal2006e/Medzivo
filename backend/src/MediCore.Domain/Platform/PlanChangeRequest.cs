using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>Where a clinic's request to move plan stands.</summary>
public enum PlanRequestStatus : byte
{
    /// <summary>Asked for; Medzivo has not answered yet.</summary>
    Pending = 1,

    /// <summary>Medzivo moved the clinic to the plan.</summary>
    Approved = 2,

    /// <summary>Medzivo said no, with a reason the clinic reads.</summary>
    Refused = 3,

    /// <summary>The clinic took it back, or asked for a different plan instead.</summary>
    Withdrawn = 4,
}

/// <summary>
/// A clinic asking to move to another plan. Until a clinic can pay for a plan itself, the
/// plan is Medzivo's to set: the clinic asks here and the admin portal answers, so nobody gives
/// themselves a bigger plan for free. A clinic has at most one request waiting at a time.
/// </summary>
public class PlanChangeRequest : Entity<long>
{
    public const int AskedByMaxLength = 100;
    public const int NoteMaxLength = 500;
    public const int DecidedByMaxLength = 256;

    private PlanChangeRequest()
    {
    }

    public PlanChangeRequest(int clinicId, int planId, int fromPlanId, string askedBy, string? note, DateTime utcNow)
    {
        ClinicId = clinicId;
        PlanId = planId;
        FromPlanId = fromPlanId;
        AskedBy = Truncate(askedBy.Trim(), AskedByMaxLength);
        Note = Blank(note) is { } text ? Truncate(text, NoteMaxLength) : null;
        AskedAt = utcNow;
        Status = PlanRequestStatus.Pending;
    }

    public int ClinicId { get; private set; }

    /// <summary>The plan asked for.</summary>
    public int PlanId { get; private set; }

    public Plan Plan { get; private set; } = null!;

    /// <summary>The plan the clinic was on when it asked, so the record still reads right after a change.</summary>
    public int FromPlanId { get; private set; }

    /// <summary>The clinic's user who asked, by name — the clinics' users are not Medzivo's.</summary>
    public string AskedBy { get; private set; } = null!;

    public string? Note { get; private set; }
    public DateTime AskedAt { get; private set; }
    public PlanRequestStatus Status { get; private set; }
    public DateTime? DecidedAt { get; private set; }

    /// <summary>Who answered: the platform user's email, or the clinic itself when it took the request back.</summary>
    public string? DecidedBy { get; private set; }

    /// <summary>Medzivo's answer in words — required when the answer is no.</summary>
    public string? Decision { get; private set; }

    public bool IsPending => Status == PlanRequestStatus.Pending;

    public void Approve(DateTime utcNow, string by, string? note) => Decide(PlanRequestStatus.Approved, utcNow, by, note);

    public void Refuse(DateTime utcNow, string by, string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw ValidationFailedException.ForField("reason", "Say why, so the clinic knows where it stands.");
        }

        Decide(PlanRequestStatus.Refused, utcNow, by, reason);
    }

    /// <summary>The clinic takes it back, or asks for another plan instead.</summary>
    public void Withdraw(DateTime utcNow, string by) => Decide(PlanRequestStatus.Withdrawn, utcNow, by, null);

    private void Decide(PlanRequestStatus status, DateTime utcNow, string by, string? note)
    {
        if (!IsPending)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This request has already been answered.");
        }

        Status = status;
        DecidedAt = utcNow;
        DecidedBy = Truncate(by.Trim(), DecidedByMaxLength);
        Decision = Blank(note) is { } text ? Truncate(text, NoteMaxLength) : null;
    }

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
}
