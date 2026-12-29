using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Security;
using MediCore.Domain.Identity;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace MediCore.Infrastructure.Identity;

public sealed class JwtOptions
{
    public const string Section = "Jwt";

    [Required]
    public string Issuer { get; set; } = "medicore";

    [Required]
    public string Audience { get; set; } = "medicore";

    /// <summary>HMAC-SHA256 key; at least 32 bytes. Never commit a production key.</summary>
    [Required]
    [MinLength(32)]
    public string SigningKey { get; set; } = string.Empty;

    [Range(1, 1440)]
    public int AccessTokenMinutes { get; set; } = 15;

    /// <summary>An unused session ends after this many days (the refresh token's sliding lifetime).</summary>
    [Range(1, 365)]
    public int RefreshTokenDays { get; set; } = 7;

    /// <summary>A session in constant use still ends after this many days: its user signs in again (ASVS 3.3.2).</summary>
    [Range(1, 365)]
    public int SessionMaxDays { get; set; } = 30;

    [Range(0, 300)]
    public int ClockSkewSeconds { get; set; } = 30;

    public SymmetricSecurityKey Key() => new(Encoding.UTF8.GetBytes(SigningKey));
}

/// <summary>Claim names in the access token. Permissions are NOT in the token — they are resolved per request.</summary>
public static class MediCoreClaims
{
    public const string Subject = JwtRegisteredClaimNames.Sub;
    public const string Name = "name";
    public const string Role = "role";
    public const string SecurityStamp = "stamp";

    /// <summary>The session (refresh-token family) the token belongs to; signing out revokes it.</summary>
    public const string Session = JwtRegisteredClaimNames.Sid;

    /// <summary>The MediCore Support visit a token belongs to (docs/27), and the member of MediCore's staff on it.</summary>
    public const string SupportSession = "sup";

    public const string SupportStaff = "sup_by";
}

public sealed class JwtTokenService(IOptions<JwtOptions> options) : ITokenService
{
    private readonly JwtOptions _options = options.Value;
    private readonly JsonWebTokenHandler _handler = new();

    public TimeSpan SessionMaxAge => TimeSpan.FromDays(_options.SessionMaxDays);

    public AccessToken CreateAccessToken(User user, Guid sessionId, DateTime utcNow, string? clinic = null, SupportTokenInfo? support = null, bool passwordOnly = false)
    {
        var expires = utcNow.AddMinutes(_options.AccessTokenMinutes);
        if (support is not null && support.EndsAt < expires)
        {
            expires = support.EndsAt;
        }

        var claims = new Dictionary<string, object>
        {
            [MediCoreClaims.Subject] = user.Id.ToString(CultureInfo.InvariantCulture),
            [MediCoreClaims.Name] = user.Username,
            [MediCoreClaims.Role] = user.RoleId.ToString(CultureInfo.InvariantCulture),
            [MediCoreClaims.SecurityStamp] = user.SecurityStamp,
            [MediCoreClaims.Session] = sessionId.ToString("N"),
        };
        if (clinic is not null)
        {
            claims[PlatformClaims.Clinic] = clinic;
        }

        if (support is not null)
        {
            claims[MediCoreClaims.SupportSession] = support.SupportSessionId.ToString(CultureInfo.InvariantCulture);
            claims[MediCoreClaims.SupportStaff] = support.StaffEmail;
        }

        if (passwordOnly)
        {
            claims[PasswordOnlySession.Claim] = "1";
        }

        var token = _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _options.Issuer,
            Audience = _options.Audience,
            IssuedAt = utcNow,
            NotBefore = utcNow,
            Expires = expires,
            Claims = claims,
            SigningCredentials = new SigningCredentials(_options.Key(), SecurityAlgorithms.HmacSha256),
        });
        return new AccessToken(token, expires);
    }

    public IssuedRefreshToken CreateRefreshToken(DateTime utcNow, DateTime sessionStartedAt, DateTime? notAfter = null, bool passwordOnly = false)
    {
        // 256 random bits, base64url without padding; only its SHA-256 is stored.
        var token = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        if (passwordOnly)
        {
            token = PasswordOnlySession.MarkRefreshToken(token);
        }

        var sliding = utcNow.AddDays(_options.RefreshTokenDays);
        var absolute = sessionStartedAt.AddDays(_options.SessionMaxDays);
        var expires = sliding < absolute ? sliding : absolute;
        return new IssuedRefreshToken(token, HashRefreshToken(token), notAfter is { } end && end < expires ? end : expires);
    }

    public string HashRefreshToken(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
