namespace MediCore.Domain.Common;

/// <summary>What somebody typed: trimmed, and nothing at all when it was only spaces.</summary>
public static class Text
{
    public static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

/// <summary>
/// A record made at a branch about a patient. A global query filter keeps it to people who may work
/// there — or who opened that patient under emergency access — so no query can forget to.
/// </summary>
public interface IBranchScoped
{
    int BranchId { get; }
    int PatientId { get; }
}
