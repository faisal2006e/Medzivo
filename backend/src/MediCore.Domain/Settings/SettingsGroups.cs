namespace MediCore.Domain.Settings;

/// <summary>
/// A typed settings group, stored as one JSON row in <c>Settings</c> under <see cref="Key"/>.
/// Defaults live here so a missing row or a missing property always has a sensible value.
/// </summary>
public interface ISettingsGroup
{
    static abstract string Key { get; }
}

public sealed record BusinessSettings : ISettingsGroup
{
    public static string Key => "Business";

    public string Name { get; init; } = "My Clinic";
    public string? LegalName { get; init; }
    public string? Address { get; init; }
    public string? Phone { get; init; }
    public string? Email { get; init; }
    public string? TaxNumber { get; init; }


    public string? LogoPath { get; init; }
}

/// <summary>
/// How the business writes dates, times, numbers and money, and its calendar — one setting for
/// the whole business, not per user (the NewSchoolSystems regional model, ADR-043). The defaults
/// are the United Kingdom's; <see cref="RegionalDefaults.ForCountry"/> has the usual values of
/// other countries, and <see cref="RegionalCatalog"/> the allowed choices.
/// </summary>
public sealed record RegionalSettings : ISettingsGroup
{
    public static string Key => "Regional";

    /// <summary>Interface language (<see cref="RegionalCatalog.Locales"/>).</summary>
    public string Locale { get; init; } = "en";

    /// <summary>ISO 3166-1 alpha-2.</summary>
    public string Country { get; init; } = "GB";

    /// <summary>IANA (or Windows) time-zone id: the business calendar and clock (BusinessDate).</summary>
    public string TimeZone { get; init; } = "Europe/London";

    public string DateFormat { get; init; } = "DD/MM/YYYY";

    /// <summary><c>12h</c> or <c>24h</c>.</summary>
    public string TimeFormat { get; init; } = "24h";

    /// <summary>0 = Sunday … 6 = Saturday.</summary>
    public int WeekStartsOn { get; init; } = 1;

    public IReadOnlyList<int> WeekendDays { get; init; } = [0, 6];

    /// <summary>Digit grouping and decimal mark (<see cref="RegionalCatalog.NumberFormats"/>).</summary>
    public string NumberFormat { get; init; } = "intl";

    /// <summary>ISO 4217.</summary>
    public string Currency { get; init; } = "GBP";

    public int CurrencyDecimals { get; init; } = 2;

    /// <summary><c>symbol</c> (£) or <c>code</c> (GBP).</summary>
    public string CurrencyDisplay { get; init; } = "symbol";

    /// <summary>The calling code phone fields start with.</summary>
    public string? PhoneCode { get; init; } = "+44";
}

public sealed record SecuritySettings : ISettingsGroup
{
    public static string Key => "Security";

    public int MaxFailedLoginAttempts { get; init; } = 5;
    public int LockoutMinutes { get; init; } = 15;
    public int PasswordMinLength { get; init; } = 8;
    public bool PasswordRequiresDigit { get; init; } = true;
    public bool PasswordRequiresLetter { get; init; } = true;

    /// <summary>Accounts that manage users, roles or settings must sign in with an authenticator app as well (spec §14).</summary>
    public bool RequireMfaForPrivileged { get; init; } = true;
}
