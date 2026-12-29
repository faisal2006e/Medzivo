using MediCore.Domain.Common;

namespace MediCore.Application.Common.Models;

public static class RowVersions
{
    public static string Encode(byte[] rowVersion) => Convert.ToBase64String(rowVersion);

    public static byte[] Decode(string? rowVersion)
    {
        if (string.IsNullOrWhiteSpace(rowVersion))
        {
            throw ValidationFailedException.ForField("rowVersion", "rowVersion is required.");
        }

        try
        {
            return Convert.FromBase64String(rowVersion);
        }
        catch (FormatException)
        {
            throw ValidationFailedException.ForField("rowVersion", "rowVersion is not valid.");
        }
    }

    /// <summary>
    /// Makes the next SaveChanges compare against the version the client read, so an edit made
    /// on stale data fails with 409 instead of silently overwriting someone else's change.
    /// </summary>
    public static void ExpectRowVersion<TEntity>(this Abstractions.IAppDbContext db, TEntity entity, string? rowVersion)
        where TEntity : class, IHasRowVersion =>
        db.Entry(entity).Property(nameof(IHasRowVersion.RowVersion)).OriginalValue = Decode(rowVersion);
}

/// <summary>
/// Password rules come from the Security settings group, so they are checked in the service. On top
/// of them a password may not be one of the best-known breached ones, nor contain its username
/// (ASVS 2.1.7).
/// </summary>
public static class PasswordPolicy
{
    public static void EnsureValid(string field, string password, Domain.Settings.SecuritySettings security, string? username = null)
    {
        var problems = new List<string>();
        if (Security.CommonPasswords.Contains(password))
        {
            problems.Add("This password is one of the most common and easily guessed; choose another.");
        }
        else if (username?.Trim() is { Length: >= 3 } name && password.Contains(name, StringComparison.OrdinalIgnoreCase))
        {
            problems.Add("Password must not contain the username.");
        }

        if (password.Length < security.PasswordMinLength)
        {
            problems.Add($"Password must be at least {security.PasswordMinLength} characters.");
        }

        if (security.PasswordRequiresLetter && !password.Any(char.IsLetter))
        {
            problems.Add("Password must contain a letter.");
        }

        if (security.PasswordRequiresDigit && !password.Any(char.IsDigit))
        {
            problems.Add("Password must contain a digit.");
        }

        if (password.Length > 128)
        {
            problems.Add("Password must be at most 128 characters.");
        }

        if (problems.Count > 0)
        {
            throw new ValidationFailedException(
                ErrorCodes.PasswordPolicy,
                string.Join(" ", problems),
                new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [.. problems] },
                new Dictionary<string, object?>
                {
                    ["minLength"] = security.PasswordMinLength,
                    ["requiresLetter"] = security.PasswordRequiresLetter,
                    ["requiresDigit"] = security.PasswordRequiresDigit,
                });
        }
    }
}
