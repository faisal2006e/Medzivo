using Microsoft.AspNetCore.Authorization;

namespace MediCore.Api.Authorization;

/// <summary>
/// Deny by default, checked at startup: every endpoint — controller actions AND minimal-API
/// endpoints (health, OpenAPI, SPA fallback) — must carry exactly one guard: [HasPermission],
/// [Authenticated], [AllowAnonymous], for the admin portal [PlatformUser] or [PlatformSelf], or for the patient portal [PortalPatient] or [PortalSelf]. The app refuses to start otherwise. (NSS checked only
/// controllers and accepted conflicting guards; both gaps are closed here.)
/// </summary>
public static class RouteGuardAudit
{
    public static IReadOnlyList<string> FindViolations(IEnumerable<EndpointDataSource> sources)
    {
        var violations = new List<string>();
        foreach (var endpoint in sources.SelectMany(s => s.Endpoints).OfType<RouteEndpoint>())
        {
            var metadata = endpoint.Metadata;
            var anonymous = metadata.GetOrderedMetadata<IAllowAnonymous>().Any();
            var authenticated = metadata.GetOrderedMetadata<AuthenticatedAttribute>().Count;
            var permission = metadata.GetOrderedMetadata<HasPermissionAttribute>().Count;
            var platform = metadata.GetOrderedMetadata<PlatformUserAttribute>().Count + metadata.GetOrderedMetadata<PlatformSelfAttribute>().Count
                + metadata.GetOrderedMetadata<PortalPatientAttribute>().Count + metadata.GetOrderedMetadata<PortalSelfAttribute>().Count;
            var otherAuthorize = metadata.GetOrderedMetadata<IAuthorizeData>().Count(a => a is not AuthenticatedAttribute and not HasPermissionAttribute and not PlatformUserAttribute and not PlatformSelfAttribute and not PortalPatientAttribute and not PortalSelfAttribute);

            var guards = (anonymous ? 1 : 0) + authenticated + permission + platform;
            var name = $"{endpoint.DisplayName} ({endpoint.RoutePattern.RawText})";
            if (guards == 0)
            {
                violations.Add($"{name}: no guard — add [HasPermission], [Authenticated], [AllowAnonymous], [PlatformUser], [PlatformSelf], [PortalPatient] or [PortalSelf].");
            }
            else if (guards > 1)
            {
                violations.Add($"{name}: {guards} guards — exactly one of [HasPermission], [Authenticated], [AllowAnonymous], [PlatformUser], [PlatformSelf], [PortalPatient] or [PortalSelf] is allowed.");
            }
            else if (otherAuthorize > 0)
            {
                violations.Add($"{name}: plain [Authorize] is not allowed — use [HasPermission] or [Authenticated].");
            }
        }

        return violations;
    }

    /// <summary>
    /// Audits the app's own route data sources (not the DI composite, which stays empty until the
    /// pipeline is built). Throws when anything is unguarded, and when there is nothing to audit.
    /// </summary>
    public static void AssertEveryRouteIsGuarded(IEndpointRouteBuilder routes, ILogger logger)
    {
        var sources = routes.DataSources.ToList();
        var count = sources.SelectMany(s => s.Endpoints).OfType<RouteEndpoint>().Count();
        if (count == 0)
        {
            throw new InvalidOperationException("Route guard audit found no endpoints — it must run after the endpoints are mapped.");
        }

        var violations = FindViolations(sources);
        if (violations.Count > 0)
        {
            throw new InvalidOperationException("Route guard audit failed:" + Environment.NewLine + string.Join(Environment.NewLine, violations));
        }

        logger.LogInformation("Route guard audit passed: {Count} endpoints, all guarded", count);
    }
}
