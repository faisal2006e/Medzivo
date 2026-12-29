using System.Net;
using MediCore.Api.Authorization;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Application.Common.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.Api.Tests;

/// <summary>
/// Every guarded endpoint × every default role: a role gets 403 exactly when it holds none of the
/// endpoint's permissions, and anonymous callers always get 401. Driven by the endpoint metadata,
/// so a new endpoint is covered the moment it is mapped.
/// </summary>
public sealed class PermissionMatrixApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    public sealed record GuardedEndpoint(string Method, string Path, IReadOnlyList<string> AnyOf, bool AuthenticatedOnly);

    private IReadOnlyList<GuardedEndpoint> Endpoints()
    {
        using var client = factory.NewClient(); // makes sure the server (and its routing) is built
        var sources = factory.Services.GetRequiredService<EndpointDataSource>();
        var result = new List<GuardedEndpoint>();
        foreach (var endpoint in sources.Endpoints.OfType<RouteEndpoint>())
        {
            // The admin portal's endpoints are not the clinics' matrix: they exist only with many clinics
            // (docs/20), where PlatformApiTests covers them.
            if (endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null
                || endpoint.Metadata.GetMetadata<PlatformUserAttribute>() is not null
                || endpoint.Metadata.GetMetadata<PlatformSelfAttribute>() is not null
                // Patients are no role: ClinicalIsolationApiTests covers the portal.
                || endpoint.Metadata.GetMetadata<PortalPatientAttribute>() is not null
                || endpoint.Metadata.GetMetadata<PortalSelfAttribute>() is not null)
            {
                continue;
            }

            var methods = endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods;
            var method = methods is { Count: > 0 } ? methods[0] : "GET";
            var path = "/" + string.Join('/', endpoint.RoutePattern.PathSegments.Select(segment => string.Concat(segment.Parts.Select(part => part switch
            {
                Microsoft.AspNetCore.Routing.Patterns.RoutePatternLiteralPart literal => literal.Content,
                Microsoft.AspNetCore.Routing.Patterns.RoutePatternParameterPart parameter => parameter.Name switch
                {
                    "id" => "999999",
                    // Reference data every signed-in user may view, so [Authenticated] column-settings
                    // endpoints are reachable by every role (for other grids the grid's own permission applies).
                    "gridId" => "branches",
                    "group" => "business",
                    "kind" => "allergies",
                    "list" => "diagnoses",
                    // Any other number in the route (a delivery on an order, say) is one that does not exist either.
                    _ when parameter.ParameterPolicies.Any(policy => policy.Content is "int" or "long") => "999999",
                    _ => "x",
                },
                _ => string.Empty,
            }))));
            var permission = endpoint.Metadata.GetMetadata<HasPermissionAttribute>();
            result.Add(new GuardedEndpoint(method, path, permission?.AnyOf ?? [], permission is null));
        }

        return result;
    }

    [Fact]
    public void Every_guarded_controller_action_is_in_the_matrix()
    {
        var guardedActions = typeof(Program).Assembly.GetTypes()
            .Where(t => typeof(Microsoft.AspNetCore.Mvc.ControllerBase).IsAssignableFrom(t))
            .SelectMany(t => t.GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.DeclaredOnly))
            .Count(m => m.GetCustomAttributes(typeof(HasPermissionAttribute), false).Length > 0 || m.GetCustomAttributes(typeof(AuthenticatedAttribute), false).Length > 0);

        Endpoints().Count(e => e.Path.StartsWith("/api/", StringComparison.Ordinal)).ShouldBe(guardedActions);
    }

    [Fact]
    public async Task Anonymous_callers_get_401_everywhere_that_is_guarded()
    {
        using var client = factory.NewClient();
        foreach (var endpoint in Endpoints())
        {
            using var response = await client.SendAsync(Request(endpoint), TestContext.Current.CancellationToken);
            response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized, $"{endpoint.Method} {endpoint.Path}");
        }
    }

    [Theory]
    [InlineData(DefaultRoles.ClinicAdmin)]
    [InlineData(DefaultRoles.Doctor)]
    [InlineData(DefaultRoles.Receptionist)]
    [InlineData(DefaultRoles.Nurse)]
    [InlineData(DefaultRoles.LabTechnician)]
    public async Task Each_role_is_allowed_exactly_what_the_matrix_grants(string role)
    {
        var held = DefaultRoles.All.Single(r => r.Name == role).Permissions.ToHashSet(StringComparer.Ordinal);
        var (client, _, _) = await factory.UserClientAsync(role);
        using var _1 = client;

        foreach (var endpoint in Endpoints())
        {
            using var response = await client.SendAsync(Request(endpoint), TestContext.Current.CancellationToken);
            var allowed = endpoint.AuthenticatedOnly || endpoint.AnyOf.Any(held.Contains);
            if (allowed)
            {
                response.StatusCode.ShouldNotBe(HttpStatusCode.Forbidden, $"{role} should reach {endpoint.Method} {endpoint.Path}");
                response.StatusCode.ShouldNotBe(HttpStatusCode.Unauthorized, $"{role} should reach {endpoint.Method} {endpoint.Path}");
            }
            else
            {
                response.StatusCode.ShouldBe(HttpStatusCode.Forbidden, $"{role} must not reach {endpoint.Method} {endpoint.Path}");
            }
        }
    }

    private static HttpRequestMessage Request(GuardedEndpoint endpoint)
    {
        var request = new HttpRequestMessage(new HttpMethod(endpoint.Method), endpoint.Path);
        if (endpoint.Method is "POST" or "PUT" or "PATCH")
        {
            // An empty object: authorization is decided before the body is even bound.
            request.Content = HttpClientExtensions.Json("{}");
        }

        return request;
    }
}
