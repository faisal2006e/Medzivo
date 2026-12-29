using System.Text.RegularExpressions;

namespace MediCore.Domain.Platform;

/// <summary>
/// A clinic's code is its address, <c>{code}.medicore.local</c> (docs/20 §1): 3–30 lowercase letters,
/// digits and hyphens, not starting or ending with a hyphen, and none the platform uses itself.
/// </summary>
public static partial class ClinicCode
{
    public const int MinLength = 3;
    public const int MaxLength = 30;

    /// <summary>Addresses the platform answers on itself, or may one day.</summary>
    public static readonly IReadOnlySet<string> Reserved = new HashSet<string>(StringComparer.Ordinal)
    {
        "admin", "app", "www", "api", "mail", "static", "assets", "cdn", "help", "support", "status",
        "billing", "docs", "blog", "dev", "test", "staging", "demo-admin", "localhost",
    };

    public static string Normalize(string? code) => (code ?? string.Empty).Trim().ToLowerInvariant();

    /// <summary>Why <paramref name="code"/> cannot be a clinic's code, or null when it can.</summary>
    public static string? Problem(string code)
    {
        if (code.Length is < MinLength or > MaxLength)
        {
            return $"A clinic's code is {MinLength} to {MaxLength} characters long.";
        }

        if (!Pattern().IsMatch(code))
        {
            return "Use lowercase letters, digits and hyphens only, not starting or ending with a hyphen.";
        }

        return Reserved.Contains(code) ? "Reserved for Medzivo." : null;
    }

    /// <summary>The clinic's database, from a template such as <c>MediCore_Clinic_{code}</c> (hyphens become underscores).</summary>
    public static string DatabaseName(string template, string code)
    {
        if (!template.Contains("{code}", StringComparison.Ordinal))
        {
            throw new ArgumentException("The clinic database template must contain {code}.", nameof(template));
        }

        return template.Replace("{code}", code.Replace('-', '_'), StringComparison.Ordinal);
    }

    [GeneratedRegex("^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")]
    private static partial Regex Pattern();
}
