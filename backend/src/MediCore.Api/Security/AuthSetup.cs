using System.Globalization;
using System.Threading.RateLimiting;
using MediCore.Api.Authorization;
using MediCore.Api.Envelope;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using MediCore.Infrastructure.Identity;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.IdentityModel.Tokens;

namespace MediCore.Api.Security;

public static class AuthSetup
{
    public const string GlobalRateLimitPolicy = "per-user";

    public static IServiceCollection AddMediCoreAuth(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer().AddJwtBearer(PlatformAuth.Scheme)
            .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, PortalAuthHandler>(PortalAuthHandler.SchemeName, null);
        PlatformAuth.Configure(services);

        // Configured from the validated JwtOptions at first use, not from configuration read
        // during registration (hosts and tests may still be adding configuration then).
        services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
            .Configure<Microsoft.Extensions.Options.IOptions<JwtOptions>>((options, jwtOptions) =>
            {
                var jwt = jwtOptions.Value;
                options.MapInboundClaims = false;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = jwt.Issuer,
                    ValidateAudience = true,
                    ValidAudience = jwt.Audience,
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = jwt.Key(),
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.FromSeconds(jwt.ClockSkewSeconds),
                    NameClaimType = MediCoreClaims.Name,
                    RoleClaimType = MediCoreClaims.Role,
                    ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
                };
                options.Events = new JwtBearerEvents
                {
                    // Permissions are not in the token, but the session is re-checked on every
                    // request: a deactivated user, a rotated security stamp (password/role change)
                    // or a signed-out session (ASVS 3.3.1) invalidates the access token immediately.
                    OnTokenValidated = async context =>
                    {
                        var principal = context.Principal!;

                        // With many clinics a token opens its own clinic only (docs/20 §4) — checked before
                        // anything touches a clinic's database.
                        var tenant = context.HttpContext.RequestServices.GetRequiredService<ITenantContext>();
                        if (tenant.IsMultiTenant && (tenant.Clinic is null || !string.Equals(principal.FindFirst(PlatformClaims.Clinic)?.Value, tenant.Clinic.Code, StringComparison.Ordinal)))
                        {
                            context.Fail("The token belongs to another clinic.");
                            return;
                        }

                        if (!int.TryParse(principal.FindFirst(MediCoreClaims.Subject)?.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var userId)
                            || !Guid.TryParseExact(principal.FindFirst(MediCoreClaims.Session)?.Value, "N", out var sessionId))
                        {
                            context.Fail("Malformed token.");
                            return;
                        }

                        var services = context.HttpContext.RequestServices;
                        if (principal.HasClaim(claim => claim.Type == PasswordOnlySession.Claim)
                            && services.GetRequiredService<Microsoft.Extensions.Options.IOptions<AuthenticatorOptions>>().Value.Enabled)
                        {
                            context.Fail("The session began without its user's authenticator.");
                            return;
                        }

                        var session = await services.GetRequiredService<IUserSessionCache>().GetAsync(userId, context.HttpContext.RequestAborted);
                        if (session is null
                            || !session.IsActive
                            || !string.Equals(session.SecurityStamp, principal.FindFirst(MediCoreClaims.SecurityStamp)?.Value, StringComparison.Ordinal)
                            || session.RoleId.ToString(CultureInfo.InvariantCulture) != principal.FindFirst(MediCoreClaims.Role)?.Value
                            || !await services.GetRequiredService<ISessionRegistry>().IsActiveAsync(sessionId, context.HttpContext.RequestAborted))
                        {
                            context.Fail("The session is no longer valid.");
                            return;
                        }

                        // What this request may read of the clinical records: its user's branches, and no more.
                        services.GetRequiredService<BranchScope>().Load(session, services.GetRequiredService<TimeProvider>().GetUtcNow().UtcDateTime);
                    },
                };
            });

        services.AddSingleton<IAuthorizationPolicyProvider, PermissionPolicyProvider>();
        services.AddScoped<IAuthorizationHandler, PermissionHandler>();
        services.AddScoped<IAuthorizationHandler, PlatformPasswordChangedHandler>();
        services.AddSingleton<Microsoft.AspNetCore.Authorization.IAuthorizationMiddlewareResultHandler, EnvelopeAuthorizationResultHandler>();
        services.AddAuthorization();

        services.AddOptions<LoginRateLimitOptions>().Bind(configuration.GetSection(LoginRateLimitOptions.Section));
        services.AddOptions<SignUpRateLimitOptions>().Bind(configuration.GetSection(SignUpRateLimitOptions.Section));
        services.AddSingleton<SignUpThrottle>();
        services.AddOptions<GlobalRateLimitOptions>().Bind(configuration.GetSection(GlobalRateLimitOptions.Section));
        services.AddSingleton<LoginThrottle>();
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(http =>
            {
                if (http.Request.Path.StartsWithSegments("/health"))
                {
                    return RateLimitPartition.GetNoLimiter("health");
                }

                // Per clinic (docs/20 §4): user 1 of one clinic does not share a bucket with user 1 of another.
                var scope = http.RequestServices.GetRequiredService<ITenantContext>().Scope;
                var key = http.User.FindFirst(MediCoreClaims.Subject)?.Value is { } sub
                    ? scope + "user:" + sub
                    : scope + "ip:" + (http.Connection.RemoteIpAddress?.ToString() ?? "unknown");
                var limits = http.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<GlobalRateLimitOptions>>().Value;
                return RateLimitPartition.GetTokenBucketLimiter(key, _ => new TokenBucketRateLimiterOptions
                {
                    TokenLimit = Math.Max(1, limits.Burst),
                    TokensPerPeriod = Math.Max(1, limits.PerSecond),
                    ReplenishmentPeriod = TimeSpan.FromSeconds(1),
                    QueueLimit = 0,
                    AutoReplenishment = true,
                });
            });
            options.OnRejected = async (context, _) =>
            {
                var retryAfter = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var wait) ? (int)Math.Ceiling(wait.TotalSeconds) : 1;
                context.HttpContext.Response.Headers.RetryAfter = retryAfter.ToString(CultureInfo.InvariantCulture);
                await ErrorResponses.WriteAsync(context.HttpContext, ErrorResponses.For(
                    StatusCodes.Status429TooManyRequests,
                    ErrorCodes.RateLimited,
                    "Too many requests. Please slow down.",
                    context.HttpContext,
                    new Dictionary<string, object?> { ["retryAfterSeconds"] = retryAfter }));
            };
        });

        return services;
    }
}

/// <summary>
/// Every request (except /health) spends a token from its caller's bucket — per user once signed
/// in, per address before: <see cref="Burst"/> at once, refilled at <see cref="PerSecond"/>. A busy
/// till scanning and pricing stays far below it; a script hammering the API is slowed to it.
/// </summary>
public sealed class GlobalRateLimitOptions
{
    public const string Section = "Security:RateLimit";

    public int Burst { get; set; } = 300;

    public int PerSecond { get; set; } = 30;
}

public sealed class LoginRateLimitOptions
{
    public const string Section = "Security:LoginRateLimit";

    public int PermitLimit { get; set; } = 5;

    public int WindowSeconds { get; set; } = 60;
}

/// <summary>How many sign-ups one address on the internet may ask for.</summary>
public sealed class SignUpRateLimitOptions
{
    public const string Section = "Security:SignUpRateLimit";

    public int PermitLimit { get; set; } = 3;

    public int WindowSeconds { get; set; } = 3600;
}

/// <summary>
/// Sign-ups from one address on the internet: three an hour. A sign-up writes a row
/// and sends an email to someone who has not asked for it, so it is cheap for Medzivo and rude to
/// the person — that is worth a tighter limit than the global one, and it is per IP because there
/// is no account to key it on yet.
/// </summary>
public sealed class SignUpThrottle(Microsoft.Extensions.Options.IOptions<SignUpRateLimitOptions> options) : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter = PartitionedRateLimiter.Create<string, string>(key =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, options.Value.PermitLimit),
            Window = TimeSpan.FromSeconds(Math.Max(1, options.Value.WindowSeconds)),
            QueueLimit = 0,
            AutoReplenishment = true,
        }));

    public void EnsureAllowed(string? ipAddress)
    {
        using var lease = _limiter.AttemptAcquire(ipAddress ?? "unknown");
        if (!lease.IsAcquired)
        {
            var retryAfter = lease.TryGetMetadata(MetadataName.RetryAfter, out var wait) ? (int)Math.Ceiling(wait.TotalSeconds) : 3600;
            throw new TooManyRequestsException("That is a few sign-ups from here already. Try again later, or get in touch.", retryAfter);
        }
    }

    public void Dispose() => _limiter.Dispose();
}

/// <summary>
/// Login attempts: 5 per minute per (IP, username) by default. Keyed on both so one terminal
/// cannot lock a whole clinic behind NAT out of the login screen, while a single account cannot be
/// hammered. Account lockout (5 failures → 15 min) is the second line of defence.
/// </summary>
public sealed class LoginThrottle(Microsoft.Extensions.Options.IOptions<LoginRateLimitOptions> options) : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter = PartitionedRateLimiter.Create<string, string>(key =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, options.Value.PermitLimit),
            Window = TimeSpan.FromSeconds(Math.Max(1, options.Value.WindowSeconds)),
            QueueLimit = 0,
            AutoReplenishment = true,
        }));

    /// <param name="scope">The clinic's (ITenantContext.Scope), or the portal's: the same username in two clinics is two accounts.</param>
    public void EnsureAllowed(string? ipAddress, string username, string scope = "")
    {
        using var lease = _limiter.AttemptAcquire($"{scope}{ipAddress}|{username.Trim().ToLowerInvariant()}");
        if (!lease.IsAcquired)
        {
            var retryAfter = lease.TryGetMetadata(MetadataName.RetryAfter, out var wait) ? (int)Math.Ceiling(wait.TotalSeconds) : 60;
            throw new TooManyRequestsException("Too many sign-in attempts. Try again in a minute.", retryAfter);
        }
    }

    public void Dispose() => _limiter.Dispose();
}
