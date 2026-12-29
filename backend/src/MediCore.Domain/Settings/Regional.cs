using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace MediCore.Domain.Settings;

/// <summary>The choices a <see cref="RegionalSettings"/> value may take — what the settings screen offers.</summary>
public static partial class RegionalCatalog
{
    /// <summary>Interface languages that ship. More are a resource file plus an entry here.</summary>
    public static IReadOnlyList<string> Locales { get; } = ["en"];

    public static IReadOnlyList<string> DateFormats { get; } =
        ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MM-YYYY", "DD.MM.YYYY", "D MMM YYYY", "MMM D, YYYY"];

    public static IReadOnlyList<string> TimeFormats { get; } = ["12h", "24h"];

    /// <summary>
    /// Digit grouping and decimal mark: <c>intl</c> 1,234,567.89 · <c>southAsian</c> 12,34,567.89 ·
    /// <c>european</c> 1.234.567,89 · <c>spaced</c> 1 234 567,89 · <c>swiss</c> 1’234’567.89.
    /// </summary>
    public static IReadOnlyList<string> NumberFormats { get; } = ["intl", "southAsian", "european", "spaced", "swiss"];

    public static IReadOnlyList<string> CurrencyDisplays { get; } = ["symbol", "code"];

    public const int MaxCurrencyDecimals = 3;
    public const int MaxWeekendDays = 3;

    /// <summary>Every ISO 4217 code this server's culture data knows, sorted.</summary>
    public static IReadOnlyList<string> Currencies { get; } = CultureInfo.GetCultures(CultureTypes.SpecificCultures)
        .Select(culture => TryRegion(culture.Name)?.ISOCurrencySymbol)
        .OfType<string>()
        .Where(code => CurrencyPattern().IsMatch(code))
        .Distinct(StringComparer.Ordinal)
        .Order(StringComparer.Ordinal)
        .ToList();

    /// <summary>Every ISO 3166-1 alpha-2 country this server's culture data knows, sorted.</summary>
    public static IReadOnlyList<string> Countries { get; } = CultureInfo.GetCultures(CultureTypes.SpecificCultures)
        .Select(culture => TryRegion(culture.Name)?.TwoLetterISORegionName)
        .OfType<string>()
        .Where(code => CountryPattern().IsMatch(code))
        .Distinct(StringComparer.Ordinal)
        .Order(StringComparer.Ordinal)
        .ToList();

    public static bool IsTimeZone(string? id) =>
        !string.IsNullOrWhiteSpace(id) && TimeZoneInfo.TryFindSystemTimeZoneById(id, out _);

    public static bool IsCurrency(string? code) => code is not null && CurrencyPattern().IsMatch(code) && Currencies.Contains(code);

    public static bool IsCountry(string? code) => code is not null && CountryPattern().IsMatch(code) && Countries.Contains(code);

    public static bool IsPhoneCode(string? code) => code is null || PhoneCodePattern().IsMatch(code);

    private static RegionInfo? TryRegion(string cultureName)
    {
        try
        {
            return new RegionInfo(cultureName);
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyPattern();

    [GeneratedRegex("^[A-Z]{2}$")]
    private static partial Regex CountryPattern();

    [GeneratedRegex(@"^\+[1-9]\d{0,3}$")]
    private static partial Regex PhoneCodePattern();
}

/// <summary>
/// "The usual settings for a country": currency, calendar and number habits, the calling code
/// and a time zone. A curated table for the countries a clinic is most likely in, and a generic
/// answer (the country's own currency, Monday weeks, weekend Saturday–Sunday) for the rest.
/// </summary>
public static class RegionalDefaults
{
    private sealed record Preset(
        string Currency,
        int Decimals,
        string DateFormat,
        string TimeFormat,
        int WeekStartsOn,
        int[] Weekend,
        string NumberFormat,
        string PhoneCode,
        string TimeZone);

    private static readonly Dictionary<string, Preset> Presets = new(StringComparer.OrdinalIgnoreCase)
    {
        ["GB"] = new("GBP", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "intl", "+44", "Europe/London"),
        ["IE"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "intl", "+353", "Europe/Dublin"),
        ["US"] = new("USD", 2, "MM/DD/YYYY", "12h", 0, [0, 6], "intl", "+1", "America/New_York"),
        ["CA"] = new("CAD", 2, "YYYY-MM-DD", "12h", 0, [0, 6], "intl", "+1", "America/Toronto"),
        ["AU"] = new("AUD", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+61", "Australia/Sydney"),
        ["NZ"] = new("NZD", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+64", "Pacific/Auckland"),
        ["PK"] = new("PKR", 0, "DD/MM/YYYY", "12h", 1, [0], "southAsian", "+92", "Asia/Karachi"),
        ["IN"] = new("INR", 2, "DD/MM/YYYY", "12h", 1, [0], "southAsian", "+91", "Asia/Kolkata"),
        ["BD"] = new("BDT", 2, "DD/MM/YYYY", "12h", 6, [5, 6], "southAsian", "+880", "Asia/Dhaka"),
        ["LK"] = new("LKR", 2, "YYYY-MM-DD", "12h", 1, [0, 6], "intl", "+94", "Asia/Colombo"),
        ["AE"] = new("AED", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+971", "Asia/Dubai"),
        ["SA"] = new("SAR", 2, "DD/MM/YYYY", "12h", 0, [5, 6], "intl", "+966", "Asia/Riyadh"),
        ["QA"] = new("QAR", 2, "DD/MM/YYYY", "12h", 0, [5, 6], "intl", "+974", "Asia/Qatar"),
        ["KW"] = new("KWD", 3, "DD/MM/YYYY", "12h", 0, [5, 6], "intl", "+965", "Asia/Kuwait"),
        ["BH"] = new("BHD", 3, "DD/MM/YYYY", "12h", 0, [5, 6], "intl", "+973", "Asia/Bahrain"),
        ["OM"] = new("OMR", 3, "DD/MM/YYYY", "12h", 0, [5, 6], "intl", "+968", "Asia/Muscat"),
        ["EG"] = new("EGP", 2, "DD/MM/YYYY", "12h", 6, [5, 6], "intl", "+20", "Africa/Cairo"),
        ["ZA"] = new("ZAR", 2, "YYYY-MM-DD", "24h", 1, [0, 6], "intl", "+27", "Africa/Johannesburg"),
        ["NG"] = new("NGN", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+234", "Africa/Lagos"),
        ["KE"] = new("KES", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+254", "Africa/Nairobi"),
        ["DE"] = new("EUR", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "european", "+49", "Europe/Berlin"),
        ["FR"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "spaced", "+33", "Europe/Paris"),
        ["ES"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "european", "+34", "Europe/Madrid"),
        ["IT"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "european", "+39", "Europe/Rome"),
        ["NL"] = new("EUR", 2, "DD-MM-YYYY", "24h", 1, [0, 6], "european", "+31", "Europe/Amsterdam"),
        ["BE"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "european", "+32", "Europe/Brussels"),
        ["PT"] = new("EUR", 2, "DD/MM/YYYY", "24h", 1, [0, 6], "spaced", "+351", "Europe/Lisbon"),
        ["CH"] = new("CHF", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "swiss", "+41", "Europe/Zurich"),
        ["SE"] = new("SEK", 2, "YYYY-MM-DD", "24h", 1, [0, 6], "spaced", "+46", "Europe/Stockholm"),
        ["NO"] = new("NOK", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "spaced", "+47", "Europe/Oslo"),
        ["DK"] = new("DKK", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "european", "+45", "Europe/Copenhagen"),
        ["PL"] = new("PLN", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "spaced", "+48", "Europe/Warsaw"),
        ["TR"] = new("TRY", 2, "DD.MM.YYYY", "24h", 1, [0, 6], "european", "+90", "Europe/Istanbul"),
        ["MY"] = new("MYR", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+60", "Asia/Kuala_Lumpur"),
        ["SG"] = new("SGD", 2, "DD/MM/YYYY", "12h", 1, [0, 6], "intl", "+65", "Asia/Singapore"),
        ["CN"] = new("CNY", 2, "YYYY-MM-DD", "24h", 1, [0, 6], "intl", "+86", "Asia/Shanghai"),
        ["JP"] = new("JPY", 0, "YYYY-MM-DD", "24h", 0, [0, 6], "intl", "+81", "Asia/Tokyo"),
    };

    /// <summary>Countries with a curated preset (the rest get the generic answer).</summary>
    public static IReadOnlyCollection<string> CuratedCountries => Presets.Keys;

    /// <summary>
    /// The usual settings for <paramref name="country"/>, keeping <paramref name="current"/>'s
    /// language. A country without a curated preset keeps the current time zone and gets its own
    /// currency (from culture data, else the current one) with neutral habits.
    /// </summary>
    public static RegionalSettings ForCountry(string country, RegionalSettings current)
    {
        var code = country.Trim().ToUpperInvariant();
        if (Presets.TryGetValue(code, out var preset))
        {
            return current with
            {
                Country = code,
                Currency = preset.Currency,
                CurrencyDecimals = preset.Decimals,
                DateFormat = preset.DateFormat,
                TimeFormat = preset.TimeFormat,
                WeekStartsOn = preset.WeekStartsOn,
                WeekendDays = preset.Weekend,
                NumberFormat = preset.NumberFormat,
                PhoneCode = preset.PhoneCode,
                TimeZone = RegionalCatalog.IsTimeZone(preset.TimeZone) ? preset.TimeZone : current.TimeZone,
            };
        }

        string? currency = null;
        try
        {
            currency = new RegionInfo(code).ISOCurrencySymbol;
        }
        catch (ArgumentException)
        {
            // An unknown country keeps the current currency.
        }

        return current with
        {
            Country = code,
            Currency = RegionalCatalog.IsCurrency(currency) ? currency! : current.Currency,
            CurrencyDecimals = 2,
            DateFormat = "DD/MM/YYYY",
            TimeFormat = "24h",
            WeekStartsOn = 1,
            WeekendDays = [0, 6],
            NumberFormat = "intl",
            PhoneCode = null,
        };
    }
}

/// <summary>
/// The server's copy of the web app's regional formatter (utils/format.ts): the same symbols,
/// grouping and date tokens, so text the server writes (a lookup hint, a receipt line) reads
/// exactly like the screen. Digits stay Latin and the calendar Gregorian.
/// </summary>
public sealed class RegionalFormatter(RegionalSettings settings)
{
    /// <summary>Currency signs, as the web app shows them. Anything else is shown by its code.</summary>
    private static readonly Dictionary<string, string> Symbols = new(StringComparer.Ordinal)
    {
        ["GBP"] = "£", ["EUR"] = "€", ["USD"] = "$", ["CAD"] = "$", ["AUD"] = "$", ["NZD"] = "$", ["SGD"] = "$",
        ["JPY"] = "¥", ["CNY"] = "¥", ["INR"] = "₹", ["PKR"] = "Rs", ["LKR"] = "Rs", ["BDT"] = "৳", ["NGN"] = "₦",
        ["TRY"] = "₺", ["PLN"] = "zł", ["ZAR"] = "R", ["KES"] = "KSh", ["MYR"] = "RM", ["CHF"] = "CHF",
        ["SEK"] = "kr", ["NOK"] = "kr", ["DKK"] = "kr",
    };

    private static readonly CultureInfo English = CultureInfo.GetCultureInfo("en-GB");

    public RegionalSettings Settings { get; } = settings;

    /// <summary>The sign money is written with: £, or the code when there is none (or when chosen).</summary>
    public static string SymbolFor(string currency, string display) =>
        display == "code" ? currency : Symbols.GetValueOrDefault(currency, currency);

    /// <summary>1234567.891 → "1,234,567.89" in the business's grouping.</summary>
    public string Number(decimal value, int decimals)
    {
        var (group, point) = Separators(Settings.NumberFormat);
        var rounded = Math.Round(value, decimals, MidpointRounding.AwayFromZero);
        var text = Math.Abs(rounded).ToString("F" + decimals.ToString(CultureInfo.InvariantCulture), CultureInfo.InvariantCulture);
        var dot = text.IndexOf('.', StringComparison.Ordinal);
        var whole = dot < 0 ? text : text[..dot];
        var fraction = dot < 0 ? string.Empty : text[(dot + 1)..];
        var grouped = Settings.NumberFormat == "southAsian" ? GroupSouthAsian(whole, group) : GroupThousands(whole, group);
        var body = fraction.Length > 0 ? grouped + point + fraction : grouped;
        return rounded < 0 ? "-" + body : body;
    }

    /// <summary>A stock quantity: grouped, up to three places, trailing zeros dropped ("1,250", "2.5").</summary>
    public string Quantity(decimal value)
    {
        var text = Number(value, 3);
        var point = Separators(Settings.NumberFormat).Point;
        return text.TrimEnd('0').TrimEnd(point[0]);
    }

    /// <summary>
    /// An amount in the business currency: "£1,250.00", "-£3.50", "1.250,00 €", "Rs 1,250".
    /// A sign before the amount is spaced from it unless it is a single non-letter character.
    /// </summary>
    public string Money(decimal value)
    {
        var number = Number(Math.Abs(value), Settings.CurrencyDecimals);
        var symbol = SymbolFor(Settings.Currency, Settings.CurrencyDisplay);
        var sign = value < 0 && Math.Round(value, Settings.CurrencyDecimals, MidpointRounding.AwayFromZero) != 0 ? "-" : string.Empty;
        if (SymbolAfter(Settings.NumberFormat))
        {
            return $"{sign}{number}\u00A0{symbol}";
        }

        // A lone sign that is not a letter (£, $, €) sits against the figure; anything else is spaced.
        var gap = symbol.Length == 1 && !char.IsLetter(symbol[0]) ? string.Empty : "\u00A0";
        return $"{sign}{symbol}{gap}{number}";
    }

    /// <summary>A calendar date in the business's date format ("14/09/2026", "14 Sept 2026").</summary>
    public string Date(DateOnly date)
    {
        var builder = new StringBuilder();
        var format = Settings.DateFormat;
        for (var index = 0; index < format.Length;)
        {
            if (Match(format, index, "YYYY"))
            {
                builder.Append(date.Year.ToString("D4", CultureInfo.InvariantCulture));
                index += 4;
            }
            else if (Match(format, index, "MMMM"))
            {
                builder.Append(English.DateTimeFormat.GetMonthName(date.Month));
                index += 4;
            }
            else if (Match(format, index, "MMM"))
            {
                builder.Append(English.DateTimeFormat.GetAbbreviatedMonthName(date.Month));
                index += 3;
            }
            else if (Match(format, index, "MM"))
            {
                builder.Append(date.Month.ToString("D2", CultureInfo.InvariantCulture));
                index += 2;
            }
            else if (Match(format, index, "DD"))
            {
                builder.Append(date.Day.ToString("D2", CultureInfo.InvariantCulture));
                index += 2;
            }
            else if (Match(format, index, "D"))
            {
                builder.Append(date.Day.ToString(CultureInfo.InvariantCulture));
                index += 1;
            }
            else
            {
                builder.Append(format[index]);
                index += 1;
            }
        }

        return builder.ToString();
    }

    /// <summary>A wall-clock time: "13:05" or "1:05 pm".</summary>
    public string Time(TimeOnly time) =>
        Settings.TimeFormat == "24h"
            ? time.ToString("HH:mm", CultureInfo.InvariantCulture)
            : $"{(time.Hour % 12 == 0 ? 12 : time.Hour % 12).ToString(CultureInfo.InvariantCulture)}:{time.Minute.ToString("D2", CultureInfo.InvariantCulture)} {(time.Hour < 12 ? "am" : "pm")}";

    /// <summary>The thousands and decimal separators of a number format.</summary>
    public static (string Group, string Point) Separators(string numberFormat) => numberFormat switch
    {
        "european" => (".", ","),
        "spaced" => ("\u202F", ","),
        "swiss" => ("’", "."),
        _ => (",", "."),
    };

    /// <summary>Continental habits put the currency after the amount ("1.250,00 €").</summary>
    public static bool SymbolAfter(string numberFormat) => numberFormat is "european" or "spaced";

    private static bool Match(string format, int index, string token) =>
        string.CompareOrdinal(format, index, token, 0, token.Length) == 0;

    private static string GroupThousands(string whole, string separator)
    {
        if (whole.Length <= 3)
        {
            return whole;
        }

        var builder = new StringBuilder();
        var head = whole.Length % 3;
        if (head > 0)
        {
            builder.Append(whole, 0, head);
        }

        for (var index = head; index < whole.Length; index += 3)
        {
            if (builder.Length > 0)
            {
                builder.Append(separator);
            }

            builder.Append(whole, index, 3);
        }

        return builder.ToString();
    }

    /// <summary>Lakh and crore grouping: the last three digits, then pairs (12,34,567).</summary>
    private static string GroupSouthAsian(string whole, string separator)
    {
        if (whole.Length <= 3)
        {
            return whole;
        }

        var last = whole[^3..];
        var rest = whole[..^3];
        var pairs = new List<string>();
        for (var end = rest.Length; end > 0; end -= 2)
        {
            pairs.Insert(0, rest[Math.Max(0, end - 2)..end]);
        }

        return string.Join(separator, pairs) + separator + last;
    }
}
