using System.Globalization;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Platform;
using MediCore.Infrastructure.Identity;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace MediCore.Api.Security;

/// <summary>
/// The admin portal's authentication scheme (docs/20 §8): tokens of the platform audience only.
/// Every request re-checks the platform user (active, same security stamp) and the session.
/// </summary>
public static class PlatformAuth
{
    public const string Scheme = "Platform";

    public static void Configure(IServiceCollection services) =>
        services.AddOptions<JwtBearerOptions>(Scheme)
            .Configure<IOptions<JwtOptions>, IOptions<PlatformOptions>>((options, jwtOptions, platformOptions) =>
            {
                var jwt = jwtOptions.Value;
                options.MapInboundClaims = false;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = jwt.Issuer,
                    ValidateAudience = true,
                    ValidAudience = platformOptions.Value.Audience,
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = jwt.Key(),
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.FromSeconds(jwt.ClockSkewSeconds),
                    NameClaimType = PlatformClaims.Email,
                    ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
                };
                options.Events = new JwtBearerEvents
                {
                    OnTokenValidated = async context =>
                    {
                        var principal = context.Principal!;
                        if (principal.FindFirst(PlatformClaims.Clinic) is not null
                            || !int.TryParse(principal.FindFirst(PlatformClaims.Subject)?.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var userId)
                            || !Guid.TryParseExact(principal.FindFirst(PlatformClaims.Session)?.Value, "N", out var sessionId))
                        {
                            context.Fail("Malformed token.");
                            return;
                        }

                        if (principal.HasClaim(claim => claim.Type == PasswordOnlySession.Claim)
                            && context.HttpContext.RequestServices.GetRequiredService<IOptions<AuthenticatorOptions>>().Value.Enabled)
                        {
                            context.Fail("The session began without its user's authenticator.");
                            return;
                        }

                        var sessions = context.HttpContext.RequestServices.GetRequiredService<IPlatformSessions>();
                        var user = await sessions.GetUserAsync(userId, context.HttpContext.RequestAborted);
                        if (user is null
                            || !user.IsActive
                            || !string.Equals(user.SecurityStamp, principal.FindFirst(PlatformClaims.SecurityStamp)?.Value, StringComparison.Ordinal)
                            || !await sessions.IsSessionActiveAsync(sessionId, context.HttpContext.RequestAborted))
                        {
                            context.Fail("The session is no longer valid.");
                        }
                    },
                };
            });
}

/// <summary>The portal's refresh cookie: its own name and path, never sent to a clinic's endpoints.</summary>
internal static class PlatformRefreshCookie
{
    public const string Name = "medicore_prt";
    public const string Path = "/api/platform/auth";

    public static string? Read(HttpRequest request) => request.Cookies[Name];

    public static void Write(HttpResponse response, string token, DateTime expiresAt) =>
        response.Cookies.Append(Name, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Strict,
            Path = Path,
            Expires = new DateTimeOffset(expiresAt, TimeSpan.Zero),
            IsEssential = true,
        });

    public static void Clear(HttpResponse response) =>
        response.Cookies.Delete(Name, new CookieOptions { HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = Path });
}
