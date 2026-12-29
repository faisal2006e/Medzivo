using MediCore.Domain.Settings;
using FluentValidation;

namespace MediCore.Application.Features.Settings;

public sealed class BusinessSettingsValidator : AbstractValidator<BusinessSettings>
{
    public BusinessSettingsValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        RuleFor(x => x.LegalName).MaximumLength(200);
        RuleFor(x => x.Address).MaximumLength(500);
        RuleFor(x => x.Phone).MaximumLength(30);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(256).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.TaxNumber).MaximumLength(50);
    }
}

/// <summary>Every field at once, each against the catalogue of choices (the settings screen offers only these).</summary>
public sealed class RegionalSettingsValidator : AbstractValidator<RegionalSettings>
{
    public RegionalSettingsValidator()
    {
        RuleFor(x => x.Locale).Must(locale => RegionalCatalog.Locales.Contains(locale)).WithMessage("Not one of the languages offered.");
        RuleFor(x => x.Country).Must(RegionalCatalog.IsCountry).WithMessage("Use a two-letter ISO 3166 country code (e.g. GB).");
        RuleFor(x => x.TimeZone).Must(RegionalCatalog.IsTimeZone).WithMessage("'{PropertyValue}' is not a time zone this server knows.");
        RuleFor(x => x.DateFormat).Must(format => RegionalCatalog.DateFormats.Contains(format)).WithMessage("Not one of the date formats offered.");
        RuleFor(x => x.TimeFormat).Must(format => RegionalCatalog.TimeFormats.Contains(format)).WithMessage("Use 12h or 24h.");
        RuleFor(x => x.WeekStartsOn).InclusiveBetween(0, 6);
        RuleFor(x => x.WeekendDays)
            .Must(days => days.Count <= RegionalCatalog.MaxWeekendDays && days.All(day => day is >= 0 and <= 6) && days.Distinct().Count() == days.Count)
            .WithMessage($"Up to {RegionalCatalog.MaxWeekendDays} different days, 0 (Sunday) to 6 (Saturday).");
        RuleFor(x => x.NumberFormat).Must(format => RegionalCatalog.NumberFormats.Contains(format)).WithMessage("Not one of the number formats offered.");
        RuleFor(x => x.Currency).Must(RegionalCatalog.IsCurrency).WithMessage("Use a three-letter ISO 4217 currency code (e.g. GBP).");
        RuleFor(x => x.CurrencyDecimals).InclusiveBetween(0, RegionalCatalog.MaxCurrencyDecimals);
        RuleFor(x => x.CurrencyDisplay).Must(display => RegionalCatalog.CurrencyDisplays.Contains(display)).WithMessage("Use symbol or code.");
        RuleFor(x => x.PhoneCode).Must(RegionalCatalog.IsPhoneCode).WithMessage("A calling code is + and up to four digits (e.g. +44).");
    }
}

public sealed class SecuritySettingsValidator : AbstractValidator<SecuritySettings>
{
    public SecuritySettingsValidator()
    {
        RuleFor(x => x.MaxFailedLoginAttempts).InclusiveBetween(0, 100);
        RuleFor(x => x.LockoutMinutes).InclusiveBetween(1, 1440);
        RuleFor(x => x.PasswordMinLength).InclusiveBetween(6, 128);
    }
}
