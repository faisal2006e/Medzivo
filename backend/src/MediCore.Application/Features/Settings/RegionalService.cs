using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;

namespace MediCore.Application.Features.Settings;

/// <summary>The values the language &amp; region screen may offer.</summary>
public sealed record RegionalChoicesDto(
    IReadOnlyList<string> Locales,
    IReadOnlyList<string> Countries,
    IReadOnlyList<string> Currencies,
    IReadOnlyList<string> DateFormats,
    IReadOnlyList<string> TimeFormats,
    IReadOnlyList<string> NumberFormats,
    IReadOnlyList<string> CurrencyDisplays,
    int MaxCurrencyDecimals,
    int MaxWeekendDays);

public sealed record RegionalDto(RegionalSettings Settings, RegionalChoicesDto Choices);

/// <summary>What the sign-in page may know before anyone signs in: the business's name and how it writes things.</summary>
public sealed record PublicRegionalDto(string BusinessName, RegionalSettings Regional);

/// <summary>
/// What the public website needs to quote a price in a visitor's own money (docs/24 §4): the
/// countries MediCore keeps a preset for, which of them is being shown, and how that country writes
/// money and dates.
/// </summary>
public sealed record PublicRegionsDto(IReadOnlyList<string> Countries, string Country, RegionalSettings Regional);

/// <summary>
/// Language &amp; region — one setting for the whole business (the NewSchoolSystems regional
/// model). Reading it is open to every signed-in user (every screen formats with it); changing
/// it needs Settings.Update and is audited like any settings change.
/// </summary>
public sealed class RegionalService(SettingsService settings)
{
    private static readonly RegionalChoicesDto Choices = new(
        RegionalCatalog.Locales,
        RegionalCatalog.Countries,
        RegionalCatalog.Currencies,
        RegionalCatalog.DateFormats,
        RegionalCatalog.TimeFormats,
        RegionalCatalog.NumberFormats,
        RegionalCatalog.CurrencyDisplays,
        RegionalCatalog.MaxCurrencyDecimals,
        RegionalCatalog.MaxWeekendDays);

    /// <summary>The curated countries, in code order, for the public website's region chooser.</summary>
    private static readonly IReadOnlyList<string> Curated =
        [.. RegionalDefaults.CuratedCountries.OrderBy(code => code, StringComparer.Ordinal)];

    /// <summary>
    /// How a country writes money and dates, for the public website (docs/24 §4). Pure: no clinic, no
    /// database, no settings — a visitor has none of those, and the answer is the same for everyone.
    /// An unknown country falls back on the United Kingdom, as a fresh installation does.
    /// </summary>
    public static PublicRegionsDto PublicRegions(string? country)
    {
        var code = country?.Trim().ToUpperInvariant();
        if (code is null || !RegionalDefaults.CuratedCountries.Contains(code))
        {
            code = "GB";
        }

        return new PublicRegionsDto(Curated, code, RegionalDefaults.ForCountry(code, new RegionalSettings()));
    }

    public async Task<RegionalDto> GetAsync(CancellationToken cancellationToken = default) =>
        new(await settings.GetAsync<RegionalSettings>(cancellationToken), Choices);

    /// <summary>The usual settings for a country, keeping the current language.</summary>
    public async Task<RegionalSettings> DefaultsAsync(string? country, CancellationToken cancellationToken = default)
    {
        var code = country?.Trim().ToUpperInvariant();
        if (!RegionalCatalog.IsCountry(code))
        {
            throw ValidationFailedException.ForField("country", "Use a two-letter ISO 3166 country code (e.g. GB).");
        }

        return RegionalDefaults.ForCountry(code!, await settings.GetAsync<RegionalSettings>(cancellationToken));
    }

    /// <summary>Tidied (codes upper-cased, weekend days sorted), validated field by field, saved and audited.</summary>
    public async Task<RegionalSettings> UpdateAsync(RegionalSettings request, CancellationToken cancellationToken = default)
    {
        // JSON may carry nulls into non-nullable fields; they become blanks the validator names.
        var tidy = request with
        {
            Locale = (request.Locale ?? string.Empty).Trim().ToLowerInvariant(),
            Country = (request.Country ?? string.Empty).Trim().ToUpperInvariant(),
            TimeZone = (request.TimeZone ?? string.Empty).Trim(),
            DateFormat = request.DateFormat ?? string.Empty,
            TimeFormat = request.TimeFormat ?? string.Empty,
            NumberFormat = request.NumberFormat ?? string.Empty,
            Currency = (request.Currency ?? string.Empty).Trim().ToUpperInvariant(),
            CurrencyDisplay = request.CurrencyDisplay ?? string.Empty,
            WeekendDays = (request.WeekendDays ?? []).Distinct().Order().ToList(),
            PhoneCode = string.IsNullOrWhiteSpace(request.PhoneCode) ? null : request.PhoneCode.Trim(),
        };

        var body = JsonSerializer.SerializeToElement(tidy, SettingsGroups.Json);
        return (RegionalSettings)await settings.UpdateGroupAsync("regional", body, cancellationToken);
    }

    public async Task<PublicRegionalDto> PublicAsync(CancellationToken cancellationToken = default)
    {
        var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
        return new PublicRegionalDto(business.Name, await settings.GetAsync<RegionalSettings>(cancellationToken));
    }
}
