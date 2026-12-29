using MediCore.Domain.Settings;

namespace MediCore.Domain.Tests;

/// <summary>
/// The server's regional formatter. The expected strings are the web formatter's
/// (utils/format.test.ts) — the two must agree character for character.
/// </summary>
public sealed class RegionalFormatterTests
{
    private const string Nbsp = "\u00A0";

    private static RegionalFormatter Uk => new(new RegionalSettings());

    [Fact]
    public void The_defaults_are_the_united_kingdoms()
    {
        var uk = new RegionalSettings();

        uk.Country.ShouldBe("GB");
        uk.Locale.ShouldBe("en");
        uk.TimeZone.ShouldBe("Europe/London");
        uk.Currency.ShouldBe("GBP");
        uk.CurrencyDecimals.ShouldBe(2);
        uk.DateFormat.ShouldBe("DD/MM/YYYY");
        uk.TimeFormat.ShouldBe("24h");
        uk.WeekStartsOn.ShouldBe(1);
        uk.WeekendDays.ShouldBe([0, 6]);
        uk.NumberFormat.ShouldBe("intl");
        uk.PhoneCode.ShouldBe("+44");
    }

    [Theory]
    [InlineData("1250", "£1,250.00")]
    [InlineData("1234567.891", "£1,234,567.89")]
    [InlineData("-3.5", "-£3.50")]
    [InlineData("0.005", "£0.01")]
    [InlineData("-0.001", "£0.00")]
    public void Uk_money_is_pounds_with_the_sign_before(string value, string expected) =>
        Uk.Money(decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture)).ShouldBe(expected);

    [Fact]
    public void Each_number_format_groups_and_marks_decimals_its_own_way()
    {
        Format("intl").Number(1234567.891m, 2).ShouldBe("1,234,567.89");
        Format("southAsian").Number(1234567.891m, 2).ShouldBe("12,34,567.89");
        Format("european").Number(1234567.891m, 2).ShouldBe("1.234.567,89");
        Format("spaced").Number(1234567.891m, 2).ShouldBe("1\u202F234\u202F567,89");
        Format("swiss").Number(1234567.891m, 2).ShouldBe("1’234’567.89");
        Format("southAsian").Number(999m, 0).ShouldBe("999");
    }

    [Fact]
    public void Continental_money_puts_the_sign_after_and_letter_signs_are_spaced()
    {
        new RegionalFormatter(new RegionalSettings { NumberFormat = "european", Currency = "EUR" }).Money(1250m).ShouldBe($"1.250,00{Nbsp}€");
        new RegionalFormatter(new RegionalSettings { NumberFormat = "southAsian", Currency = "PKR", CurrencyDecimals = 0 }).Money(125000m).ShouldBe($"Rs{Nbsp}1,25,000");
        new RegionalFormatter(new RegionalSettings { CurrencyDisplay = "code" }).Money(5m).ShouldBe($"GBP{Nbsp}5.00");
        new RegionalFormatter(new RegionalSettings { Currency = "XAF" }).Money(5m).ShouldBe($"XAF{Nbsp}5.00");
    }

    [Theory]
    [InlineData("24", "24")]
    [InlineData("2.5", "2.5")]
    [InlineData("1250.125", "1,250.125")]
    [InlineData("0", "0")]
    public void Quantities_drop_trailing_zeros(string value, string expected) =>
        Uk.Quantity(decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture)).ShouldBe(expected);

    [Theory]
    [InlineData("DD/MM/YYYY", "05/09/2026")]
    [InlineData("MM/DD/YYYY", "09/05/2026")]
    [InlineData("YYYY-MM-DD", "2026-09-05")]
    [InlineData("DD.MM.YYYY", "05.09.2026")]
    [InlineData("D MMM YYYY", "5 {Sep} 2026")]
    [InlineData("MMM D, YYYY", "{Sep} 5, 2026")]
    public void Dates_follow_the_chosen_pattern(string pattern, string expected) =>
        new RegionalFormatter(new RegionalSettings { DateFormat = pattern }).Date(new DateOnly(2026, 9, 5))
            .ShouldBe(expected.Replace("{Sep}", System.Globalization.CultureInfo.GetCultureInfo("en-GB").DateTimeFormat.GetAbbreviatedMonthName(9), StringComparison.Ordinal));

    [Fact]
    public void Times_follow_the_twelve_or_twenty_four_hour_clock()
    {
        Uk.Time(new TimeOnly(13, 5)).ShouldBe("13:05");
        new RegionalFormatter(new RegionalSettings { TimeFormat = "12h" }).Time(new TimeOnly(13, 5)).ShouldBe("1:05 pm");
        new RegionalFormatter(new RegionalSettings { TimeFormat = "12h" }).Time(new TimeOnly(0, 30)).ShouldBe("12:30 am");
    }

    private static RegionalFormatter Format(string numberFormat) => new(new RegionalSettings { NumberFormat = numberFormat });
}

public sealed class RegionalDefaultsTests
{
    [Fact]
    public void The_usual_uk_settings_are_the_defaults()
    {
        var uk = RegionalDefaults.ForCountry("gb", new RegionalSettings { Currency = "PKR", TimeZone = "Asia/Karachi" });
        var defaults = new RegionalSettings();

        // Records compare lists by reference, so the weekend is compared on its own.
        uk.WeekendDays.ShouldBe(defaults.WeekendDays);
        IReadOnlyList<int> same = [];
        (uk with { WeekendDays = same }).ShouldBe(defaults with { WeekendDays = same });
    }

    [Fact]
    public void A_curated_country_brings_its_habits_and_keeps_the_language()
    {
        var pakistan = RegionalDefaults.ForCountry("PK", new RegionalSettings());

        pakistan.Country.ShouldBe("PK");
        pakistan.Currency.ShouldBe("PKR");
        pakistan.CurrencyDecimals.ShouldBe(0);
        pakistan.NumberFormat.ShouldBe("southAsian");
        pakistan.TimeFormat.ShouldBe("12h");
        pakistan.WeekendDays.ShouldBe([0]);
        pakistan.PhoneCode.ShouldBe("+92");
        pakistan.TimeZone.ShouldBe("Asia/Karachi");
        pakistan.Locale.ShouldBe("en");
    }

    [Fact]
    public void Another_country_gets_its_own_currency_and_neutral_habits()
    {
        var chile = RegionalDefaults.ForCountry("CL", new RegionalSettings());

        chile.Currency.ShouldBe("CLP");
        chile.PhoneCode.ShouldBeNull();
        chile.TimeZone.ShouldBe("Europe/London"); // no preset: the zone is left as it was
    }

    [Fact]
    public void Every_curated_preset_is_valid_against_the_catalogue()
    {
        foreach (var country in RegionalDefaults.CuratedCountries)
        {
            var preset = RegionalDefaults.ForCountry(country, new RegionalSettings());
            RegionalCatalog.IsCountry(preset.Country).ShouldBeTrue(country);
            RegionalCatalog.IsCurrency(preset.Currency).ShouldBeTrue(country);
            RegionalCatalog.IsTimeZone(preset.TimeZone).ShouldBeTrue(country);
            RegionalCatalog.DateFormats.ShouldContain(preset.DateFormat);
            RegionalCatalog.NumberFormats.ShouldContain(preset.NumberFormat);
            RegionalCatalog.IsPhoneCode(preset.PhoneCode).ShouldBeTrue(country);
        }
    }

    [Fact]
    public void The_catalogue_knows_the_common_currencies_countries_and_zones()
    {
        RegionalCatalog.Currencies.ShouldContain("GBP");
        RegionalCatalog.Currencies.ShouldContain("EUR");
        RegionalCatalog.Countries.ShouldContain("GB");
        RegionalCatalog.IsTimeZone("Europe/London").ShouldBeTrue();
        RegionalCatalog.IsTimeZone("Mars/Olympus").ShouldBeFalse();
        RegionalCatalog.IsPhoneCode("+44").ShouldBeTrue();
        RegionalCatalog.IsPhoneCode("0044").ShouldBeFalse();
    }
}
