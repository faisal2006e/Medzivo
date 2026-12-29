using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>
/// One of Medzivo's own bank accounts, which clinics pay into. Nothing about it is secret: a clinic
/// is shown all of it. One at a time is shown; with none, a clinic is told to get in touch instead.
/// </summary>
public class ReceivingAccount : Entity<int>, IHasRowVersion
{
    public const int NameMaxLength = 120;
    public const int NumberMaxLength = 60;
    public const int InstructionsMaxLength = 1000;

    private ReceivingAccount()
    {
    }

    public ReceivingAccount(string accountName, string bankName, string accountNumber, string? instructions, DateTime now)
    {
        CreatedAt = now;
        Update(accountName, bankName, accountNumber, instructions, now);
    }

    /// <summary>The account title, as the bank writes it.</summary>
    public string AccountName { get; private set; } = null!;

    public string BankName { get; private set; } = null!;

    /// <summary>The account number or IBAN, or a wallet's phone number.</summary>
    public string AccountNumber { get; private set; } = null!;

    /// <summary>Anything else to do, such as what to write as the reference.</summary>
    public string? Instructions { get; private set; }

    /// <summary>Whether this is the account clinics are shown.</summary>
    public bool IsShown { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime UpdatedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Update(string accountName, string bankName, string accountNumber, string? instructions, DateTime now)
    {
        AccountName = Required(accountName, "accountName", NameMaxLength);
        BankName = Required(bankName, "bankName", NameMaxLength);
        AccountNumber = Required(accountNumber, "accountNumber", NumberMaxLength);
        Instructions = string.IsNullOrWhiteSpace(instructions) ? null : instructions.Trim();
        UpdatedAt = now;
    }

    public void Show(bool shown, DateTime now)
    {
        IsShown = shown;
        UpdatedAt = now;
    }

    private static string Required(string value, string field, int max)
    {
        var trimmed = (value ?? string.Empty).Trim();
        return trimmed.Length == 0 || trimmed.Length > max
            ? throw ValidationFailedException.ForField(field, $"Enter 1 to {max} characters.")
            : trimmed;
    }
}
