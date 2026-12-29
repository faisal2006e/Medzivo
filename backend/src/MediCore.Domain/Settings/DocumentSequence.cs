using System.Globalization;
using MediCore.Domain.Common;

namespace MediCore.Domain.Settings;

/// <summary>Stored as tinyint — values are fixed forever and never reordered.</summary>
public enum SequenceKind : byte
{
    Patient = 1,
    Appointment = 2,
    Encounter = 3,
    Prescription = 4,
    LabOrder = 5,
    Employee = 14,
}

/// <summary>
/// Gap-free numbering for one document type. <see cref="NextNumber"/> is only ever advanced by
/// the row-locked <c>UPDATE … OUTPUT</c> in the document number generator, inside the posting
/// transaction, so a rolled-back document gives its number back.
/// </summary>
[Audited(Module = "Settings")]
public class DocumentSequence : Entity<int>
{
    public const int PrefixMaxLength = 20;
    public const byte MaxPadding = 12;
    public const string YearToken = "{YYYY}";

    private DocumentSequence()
    {
    }

    public DocumentSequence(SequenceKind documentType, string prefix, byte padding, long nextNumber = 1)
    {
        DocumentType = documentType;
        Prefix = prefix;
        Padding = padding;
        NextNumber = nextNumber;
    }

    public SequenceKind DocumentType { get; private set; }
    public string Prefix { get; private set; } = null!;
    public byte Padding { get; private set; }
    public long NextNumber { get; private set; }

    public void UpdateFormat(string prefix, byte padding)
    {
        if (padding > MaxPadding)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, $"Padding cannot exceed {MaxPadding} digits.");
        }

        Prefix = prefix;
        Padding = padding;
    }

    /// <summary>
    /// Moves the next number on — to start the series at 1001, say. Never back: a number already
    /// given out would be given out again.
    /// </summary>
    public void MoveNextNumberTo(long nextNumber)
    {
        if (nextNumber < NextNumber)
        {
            throw ValidationFailedException.ForField(
                "nextNumber",
                $"The next number can only move forward: {NextNumber.ToString(CultureInfo.InvariantCulture)} or more, or numbers already given out would repeat.");
        }

        NextNumber = nextNumber;
    }

    /// <summary>Formats a number with this sequence's prefix; <c>{YYYY}</c> becomes the business year.</summary>
    public static string Format(string prefix, byte padding, long number, int businessYear) =>
        prefix.Replace(YearToken, businessYear.ToString("D4", CultureInfo.InvariantCulture), StringComparison.Ordinal)
        + number.ToString(CultureInfo.InvariantCulture).PadLeft(padding, '0');
}
