using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform;

public enum PlatformMode
{
    /// <summary>One clinic per installation: the Windows installer, Docker, development, the existing tests.</summary>
    [System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1720:Identifier contains type name", Justification = "The documented configuration value Platform:Mode=Single (docs/20 §2).")]
    Single,

    /// <summary>MediCore: many clinics, each at <c>{code}.{BaseDomain}</c> with its own database (docs/20 §2).</summary>
    Multi,
}

/// <summary>The <c>Platform</c> settings (docs/20 §2).</summary>
public sealed class PlatformOptions
{
    public const string Section = "Platform";

    public PlatformMode Mode { get; set; } = PlatformMode.Single;

    /// <summary>The domain the clinics are under, e.g. <c>medicore.local</c>; <c>localhost</c> in development.</summary>
    public string BaseDomain { get; set; } = string.Empty;

    /// <summary>The country new clinics start in (ISO 3166-1 alpha-2): their currency, dates and time zone.</summary>
    public string Country { get; set; } = "PK";

    /// <summary>A clinic's database name; <c>{code}</c> is replaced by its code, hyphens as underscores.</summary>
    public string ClinicDatabase { get; set; } = "MediCore_Clinic_{code}";

    /// <summary>A clinic's web address; <c>{code}</c> and <c>{domain}</c> are filled in.</summary>
    public string ClinicUrl { get; set; } = "https://{code}.{domain}";

    /// <summary>The audience of the admin portal's tokens, which no clinic accepts.</summary>
    public string Audience { get; set; } = "medicore-platform";

    /// <summary>The first platform user, created with the platform database (when both are set).</summary>
    public SeedAdminOptions SeedAdmin { get; set; } = new();

    public bool IsMulti => Mode == PlatformMode.Multi;

    public string ClinicAddress(string code) =>
        ClinicUrl.Replace("{code}", code, StringComparison.Ordinal).Replace("{domain}", BaseDomain, StringComparison.Ordinal);

    /// <summary>The website's own address: a clinic's, without the clinic.</summary>
    public string SiteAddress => ClinicUrl
        .Replace("{code}.", string.Empty, StringComparison.Ordinal)
        .Replace("{domain}", BaseDomain, StringComparison.Ordinal)
        .TrimEnd('/');

    public string DatabaseNameFor(string code) => ClinicCode.DatabaseName(ClinicDatabase, code);

    public sealed class SeedAdminOptions
    {
        public string? Email { get; set; }

        public string? FullName { get; set; }

        /// <summary>A one-time password: changed at the first sign-in.</summary>
        public string? Password { get; set; }
    }
}
