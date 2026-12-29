using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>
/// A clinic saying it has paid Medzivo's bank: what it says it sent, and the slip it
/// uploaded to show for it.
///
/// <para>
/// <b>A claim is not money.</b> Nothing about the clinic moves while one waits: Medzivo looks at its own
/// statement, and accepting the claim is what records the payment and moves the dates. A screenshot
/// proves nothing on its own — it is there so the person checking knows what to look for.
/// </para>
/// </summary>
public class PaymentClaim : Entity<long>
{
    public const int ReferenceMaxLength = 100;
    public const int NoteMaxLength = 500;
    public const int ByMaxLength = 256;
    public const int ProofMaxLength = 400;

    private PaymentClaim()
    {
    }

    public PaymentClaim(
        int clinicId,
        int accountId,
        int planId,
        decimal amount,
        DateOnly paidOn,
        int months,
        string? reference,
        string? note,
        string proofPath,
        string claimedBy,
        DateTime now)
    {
        if (amount <= 0)
        {
            throw ValidationFailedException.ForField("amount", "Say how much you sent.");
        }

        if (months is < 1 or > ClinicPayment.MaxMonths)
        {
            throw ValidationFailedException.ForField("months", $"A payment covers 1 to {ClinicPayment.MaxMonths} months.");
        }

        if (string.IsNullOrWhiteSpace(proofPath))
        {
            throw ValidationFailedException.ForField("file", "Attach the transfer slip.");
        }

        ClinicId = clinicId;
        AccountId = accountId;
        PlanId = planId;
        Amount = decimal.Round(amount, 4);
        PaidOn = paidOn;
        Months = months;
        Reference = Text(reference, ReferenceMaxLength);
        Note = Text(note, NoteMaxLength);
        ProofPath = proofPath;
        ClaimedBy = Text(claimedBy, ByMaxLength) ?? "a user";
        ClaimedAt = now;
        Status = PaymentClaimStatus.Waiting;
    }

    public int ClinicId { get; private set; }

    /// <summary>The receiving account it was sent to: the one the clinic was shown.</summary>
    public int AccountId { get; private set; }

    /// <summary>What it is paying for: its own plan again, or the one it wants to move to.</summary>
    public int PlanId { get; private set; }

    public decimal Amount { get; private set; }

    /// <summary>The day the clinic says it sent the money.</summary>
    public DateOnly PaidOn { get; private set; }

    public int Months { get; private set; }

    /// <summary>What the bank calls the transfer, so it can be found on a statement.</summary>
    public string? Reference { get; private set; }

    public string? Note { get; private set; }

    /// <summary>Where the slip is kept among the clinic's own private files.</summary>
    public string ProofPath { get; private set; } = null!;

    public string ClaimedBy { get; private set; } = null!;
    public DateTime ClaimedAt { get; private set; }
    public PaymentClaimStatus Status { get; private set; }
    public DateTime? DecidedAt { get; private set; }
    public string? DecidedBy { get; private set; }

    /// <summary>Medzivo's words: why it was refused, or a note with the acceptance.</summary>
    public string? Decision { get; private set; }

    /// <summary>The payment it became, once accepted.</summary>
    public int? PaymentId { get; private set; }

    public bool IsWaiting => Status == PaymentClaimStatus.Waiting;

    /// <summary>The money was found: this claim is now a payment on the clinic.</summary>
    public void Accept(DateTime utcNow, string by, int paymentId, string? note)
    {
        Decide(PaymentClaimStatus.Accepted, utcNow, by, note);
        PaymentId = paymentId;
    }

    /// <summary>The money was not found, or it was not what the clinic says. The clinic reads the reason.</summary>
    public void Refuse(DateTime utcNow, string by, string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw ValidationFailedException.ForField("reason", "Say why, so the clinic knows where it stands.");
        }

        Decide(PaymentClaimStatus.Refused, utcNow, by, reason);
    }

    private void Decide(PaymentClaimStatus status, DateTime utcNow, string by, string? note)
    {
        if (!IsWaiting)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This transfer has already been answered.");
        }

        Status = status;
        DecidedAt = utcNow;
        DecidedBy = Text(by, ByMaxLength) ?? "system";
        Decision = Text(note, NoteMaxLength);
    }

    private static string? Text(string? value, int max)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= max ? trimmed : trimmed[..max];
    }
}

/// <summary>Where a clinic's claimed transfer stands.</summary>
public enum PaymentClaimStatus : byte
{
    /// <summary>Said, not seen: Medzivo has not looked at it yet.</summary>
    Waiting = 1,

    /// <summary>Medzivo found the money and recorded the payment.</summary>
    Accepted = 2,

    /// <summary>Medzivo did not find it, and said why.</summary>
    Refused = 3,
}
