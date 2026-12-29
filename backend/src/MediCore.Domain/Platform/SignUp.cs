using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>Where someone who asked for a clinic has got to.</summary>
public enum SignUpStatus : byte
{
    /// <summary>The form is in; the address has not been proved yet. Nothing exists but this row.</summary>
    Waiting = 1,

    /// <summary>The link was opened, and the clinic is theirs.</summary>
    Created = 2,

    /// <summary>Nobody opened the link in time.</summary>
    Expired = 3,

    /// <summary>Medzivo turned it away.</summary>
    Refused = 4,
}

/// <summary>
/// Someone asking for a clinic of their own. <b>It is a row and nothing else</b> until
/// the address is proved: no database, no subdomain taken, no account. Opening the link in the email
/// is what creates the clinic — so a typed-in address nobody owns creates nothing at all.
/// </summary>
public class SignUp : Entity<long>
{
    public const int BusinessMaxLength = 100;
    public const int ContactMaxLength = 300;
    public const int ReasonMaxLength = 500;

    /// <summary>Long enough to find the email in a busy inbox, short enough not to go stale.</summary>
    public static readonly TimeSpan LinkLifetime = TimeSpan.FromHours(48);

    private SignUp()
    {
    }

    public SignUp(
        string code,
        string businessName,
        string contactName,
        string email,
        string? phone,
        int planId,
        string tokenHash,
        string? fromIp,
        DateTime now)
    {
        Code = code.Trim().ToLowerInvariant();
        BusinessName = Text(businessName, BusinessMaxLength) ?? throw ValidationFailedException.ForField("businessName", "What is the business called?");
        ContactName = Text(contactName, ContactMaxLength) ?? throw ValidationFailedException.ForField("contactName", "Who are you?");
        Email = Text(email, ContactMaxLength)?.ToLowerInvariant() ?? throw ValidationFailedException.ForField("email", "Where should the link go?");
        Phone = Text(phone, 50);
        PlanId = planId;
        TokenHash = tokenHash;
        FromIp = Text(fromIp, 64);
        AskedAt = now;
        ExpiresAt = now + LinkLifetime;
        Status = SignUpStatus.Waiting;
    }

    /// <summary>The address they asked for: <c>{code}.medzivo.net</c>, theirs only once proved.</summary>
    public string Code { get; private set; } = null!;

    public string BusinessName { get; private set; } = null!;
    public string ContactName { get; private set; } = null!;
    public string Email { get; private set; } = null!;
    public string? Phone { get; private set; }
    public int PlanId { get; private set; }

    /// <summary>Only the hash of the link's code is kept.</summary>
    public string TokenHash { get; private set; } = null!;

    public string? FromIp { get; private set; }
    public DateTime AskedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
    public SignUpStatus Status { get; private set; }
    public DateTime? DecidedAt { get; private set; }

    /// <summary>The clinic this became.</summary>
    public int? ClinicId { get; private set; }

    /// <summary>Why it was turned away, in words the person reads.</summary>
    public string? Reason { get; private set; }

    public bool IsWaiting(DateTime utcNow) => Status == SignUpStatus.Waiting && utcNow < ExpiresAt;

    /// <summary>The link was opened in time: this is now a clinic.</summary>
    public void Created(int clinicId, DateTime utcNow)
    {
        if (!IsWaiting(utcNow))
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This link has been used or has run out.");
        }

        Status = SignUpStatus.Created;
        ClinicId = clinicId;
        DecidedAt = utcNow;
    }

    /// <summary>Nobody came: the hourly check closes it, and the address is free again.</summary>
    public void Expire(DateTime utcNow)
    {
        if (Status != SignUpStatus.Waiting)
        {
            return;
        }

        Status = SignUpStatus.Expired;
        DecidedAt = utcNow;
    }

    /// <summary>Medzivo turns it away — a name it will not give out, or an address it does not believe.</summary>
    public void Refuse(string reason, DateTime utcNow)
    {
        if (Status != SignUpStatus.Waiting)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This sign-up has already been answered.");
        }

        Status = SignUpStatus.Refused;
        Reason = Text(reason, ReasonMaxLength) ?? throw ValidationFailedException.ForField("reason", "Say why.");
        DecidedAt = utcNow;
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
