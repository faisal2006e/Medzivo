using MediCore.Api.Envelope;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.Extensions.Options;

namespace MediCore.Api.Authorization;

/// <summary>The action requires ANY ONE of the listed permissions (resolved server-side per request, not from the token).</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class HasPermissionAttribute : AuthorizeAttribute
{
    public const string PolicyPrefix = "perm:";

    public HasPermissionAttribute(params string[] anyOf)
        : base(PolicyPrefix + string.Join('|', anyOf))
    {
        if (anyOf.Length == 0)
        {
            throw new ArgumentException("At least one permission is required.", nameof(anyOf));
        }

        foreach (var code in anyOf)
        {
            if (!Permissions.IsDefined(code))
            {
                throw new ArgumentException($"'{code}' is not in the permission catalog.", nameof(anyOf));
            }
        }

        AnyOf = anyOf;
    }

    public IReadOnlyList<string> AnyOf { get; }
}

/// <summary>Any signed-in user may call the action (e.g. /me, their own grid settings).</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class AuthenticatedAttribute : AuthorizeAttribute
{
    public const string PolicyName = "authenticated";

    public AuthenticatedAttribute()
        : base(PolicyName)
    {
    }
}

/// <summary>The admin portal (docs/20 §8): a platform user, signed in (docs/21 §2), whose first password is changed.</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class PlatformUserAttribute : AuthorizeAttribute
{
    public const string PolicyName = "platform";

    public PlatformUserAttribute()
        : base(PolicyName)
    {
        AuthenticationSchemes = Security.PlatformAuth.Scheme;
    }
}

/// <summary>A platform user's own endpoints (/me, change-password), open while a first password still has to change.</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class PlatformSelfAttribute : AuthorizeAttribute
{
    public const string PolicyName = "platform-self";

    public PlatformSelfAttribute()
        : base(PolicyName)
    {
        AuthenticationSchemes = Security.PlatformAuth.Scheme;
    }
}

/// <summary>The patient portal: a signed-in patient whose first password is changed.</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class PortalPatientAttribute : AuthorizeAttribute
{
    public const string PolicyName = "portal";

    public PortalPatientAttribute()
        : base(PolicyName)
    {
        AuthenticationSchemes = Security.PortalAuthHandler.SchemeName;
    }
}

/// <summary>A patient's own sign-in, open while a first password still has to change.</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class PortalSelfAttribute : AuthorizeAttribute
{
    public const string PolicyName = "portal-self";

    public PortalSelfAttribute()
        : base(PolicyName)
    {
        AuthenticationSchemes = Security.PortalAuthHandler.SchemeName;
    }
}

public sealed class PlatformPasswordChangedRequirement : IAuthorizationRequirement;

/// <remarks>
/// Every authorization builds every handler, the clinics' requests included: the platform's
/// sessions (and so its database) are resolved only when a portal requirement is checked.
/// </remarks>
public sealed class PlatformPasswordChangedHandler(Application.Features.Platform.ICurrentPlatformUser current, IServiceProvider services)
    : AuthorizationHandler<PlatformPasswordChangedRequirement>
{
    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, PlatformPasswordChangedRequirement requirement)
    {
        var sessions = services.GetRequiredService<Application.Features.Platform.IPlatformSessions>();
        if (current.UserId is not { } id || await sessions.GetUserAsync(id) is not { IsActive: true } user)
        {
            return;
        }

        if (user.MustChangePassword)
        {
            context.Fail(new AuthorizationFailureReason(this, PermissionHandler.PasswordChangeRequiredReason));
            return;
        }

        context.Succeed(requirement);
    }
}

public sealed class PermissionRequirement(IReadOnlyList<string> anyOf) : IAuthorizationRequirement
{
    public IReadOnlyList<string> AnyOf { get; } = anyOf;
}

/// <summary>Builds "perm:A|B" policies on demand; everything else falls through to the default provider.</summary>
public sealed class PermissionPolicyProvider(IOptions<AuthorizationOptions> options) : IAuthorizationPolicyProvider
{
    private readonly DefaultAuthorizationPolicyProvider _fallback = new(options);

    public Task<AuthorizationPolicy> GetDefaultPolicyAsync() => _fallback.GetDefaultPolicyAsync();

    public Task<AuthorizationPolicy?> GetFallbackPolicyAsync() => _fallback.GetFallbackPolicyAsync();

    public Task<AuthorizationPolicy?> GetPolicyAsync(string policyName)
    {
        if (policyName.StartsWith(HasPermissionAttribute.PolicyPrefix, StringComparison.Ordinal))
        {
            var codes = policyName[HasPermissionAttribute.PolicyPrefix.Length..].Split('|', StringSplitOptions.RemoveEmptyEntries);
            return Task.FromResult<AuthorizationPolicy?>(new AuthorizationPolicyBuilder(JwtBearerDefaults.AuthenticationScheme)
                .RequireAuthenticatedUser()
                .AddRequirements(new PermissionRequirement(codes))
                .Build());
        }

        if (policyName == AuthenticatedAttribute.PolicyName)
        {
            return Task.FromResult<AuthorizationPolicy?>(new AuthorizationPolicyBuilder(JwtBearerDefaults.AuthenticationScheme)
                .RequireAuthenticatedUser()
                .Build());
        }

        if (policyName == PlatformUserAttribute.PolicyName)
        {
            return Task.FromResult<AuthorizationPolicy?>(new AuthorizationPolicyBuilder(Security.PlatformAuth.Scheme)
                .RequireAuthenticatedUser()
                .AddRequirements(new PlatformPasswordChangedRequirement())
                .Build());
        }

        if (policyName == PlatformSelfAttribute.PolicyName)
        {
            return Task.FromResult<AuthorizationPolicy?>(new AuthorizationPolicyBuilder(Security.PlatformAuth.Scheme)
                .RequireAuthenticatedUser()
                .Build());
        }

        if (policyName is PortalPatientAttribute.PolicyName or PortalSelfAttribute.PolicyName)
        {
            var builder = new AuthorizationPolicyBuilder(Security.PortalAuthHandler.SchemeName).RequireAuthenticatedUser().RequireClaim(Security.PortalAuthHandler.PatientClaim);
            return Task.FromResult<AuthorizationPolicy?>((policyName == PortalSelfAttribute.PolicyName
                ? builder
                : builder.RequireAssertion(context => !context.User.HasClaim(claim => claim.Type == Security.PortalAuthHandler.MustChangeClaim))).Build());
        }

        return _fallback.GetPolicyAsync(policyName);
    }
}

public sealed class PermissionHandler(
    ICurrentUser currentUser,
    IUserSessionCache sessions,
    ICurrentPermissions currentPermissions,
    ISettingsService settings,
    IOptions<AuthenticatorOptions> authenticators)
    : AuthorizationHandler<PermissionRequirement>
{
    /// <summary>Failure reason for a user who must change a temporary password before doing anything else.</summary>
    public const string PasswordChangeRequiredReason = ErrorCodes.PasswordChangeRequired;

    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, PermissionRequirement requirement)
    {
        // A temporary (seeded or admin-reset) password only opens the caller's own endpoints
        // ([Authenticated]: /me, change-password, their grid settings) until it is changed.
        var session = currentUser.UserId is { } userId ? await sessions.GetAsync(userId) : null;
        if (session is { MustChangePassword: true })
        {
            context.Fail(new AuthorizationFailureReason(this, PasswordChangeRequiredReason));
            return;
        }

        var permissions = await currentPermissions.GetAsync();

        // An account that manages others opens nothing until it signs in with an authenticator (spec §14),
        // unless this server has the authenticator switched off.
        if (authenticators.Value.Enabled && session is { HasAuthenticator: false } && Privilege.Includes(permissions)
            && (await settings.GetAsync<Domain.Settings.SecuritySettings>()).RequireMfaForPrivileged)
        {
            context.Fail(new AuthorizationFailureReason(this, ErrorCodes.MfaSetupRequired));
            return;
        }

        if (permissions.HasAny(requirement.AnyOf))
        {
            context.Succeed(requirement);
        }
    }
}

/// <summary>401/403 from the authorization middleware get the same envelope as every other error.</summary>
public sealed class EnvelopeAuthorizationResultHandler : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _default = new();

    public async Task HandleAsync(RequestDelegate next, HttpContext context, AuthorizationPolicy policy, PolicyAuthorizationResult authorizeResult)
    {
        if (authorizeResult.Challenged)
        {
            context.Response.Headers.WWWAuthenticate = "Bearer";
            await ErrorResponses.WriteAsync(context, ErrorResponses.For(StatusCodes.Status401Unauthorized, ErrorCodes.Unauthorized, "Authentication required.", context));
            return;
        }

        if (authorizeResult.Forbidden
            && authorizeResult.AuthorizationFailure?.FailureReasons.Any(r => r.Message == PermissionHandler.PasswordChangeRequiredReason) == true)
        {
            await ErrorResponses.WriteAsync(context, ErrorResponses.For(
                StatusCodes.Status403Forbidden,
                ErrorCodes.PasswordChangeRequired,
                "You must change your password before continuing.",
                context));
            return;
        }

        if (authorizeResult.Forbidden && authorizeResult.AuthorizationFailure?.FailureReasons.Any(r => r.Message == ErrorCodes.MfaSetupRequired) == true)
        {
            await ErrorResponses.WriteAsync(context, ErrorResponses.For(
                StatusCodes.Status403Forbidden,
                ErrorCodes.MfaSetupRequired,
                "Your role needs an authenticator app. Set one up to continue.",
                context));
            return;
        }

        if (authorizeResult.Forbidden)
        {
            var required = policy.Requirements.OfType<PermissionRequirement>().SelectMany(r => r.AnyOf).ToList();
            var message = required.Count == 0
                ? "You do not have permission to do this."
                : $"You need the '{string.Join("' or '", required)}' permission to do this.";
            await ErrorResponses.WriteAsync(context, ErrorResponses.For(
                StatusCodes.Status403Forbidden,
                ErrorCodes.Forbidden,
                message,
                context,
                required.Count == 0 ? null : new Dictionary<string, object?> { ["requiredPermissions"] = required }));
            return;
        }

        await _default.HandleAsync(next, context, policy, authorizeResult);
    }
}
