using System.Reflection;
using MediCore.Api.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.Primitives;

namespace MediCore.ArchitectureTests;

/// <summary>Clean Architecture, enforced: Domain ← Application ← Infrastructure ← Api.</summary>
public sealed class LayerTests
{
    private static readonly Assembly Domain = typeof(MediCore.Domain.Common.DomainException).Assembly;
    private static readonly Assembly Application = typeof(MediCore.Application.DependencyInjection).Assembly;
    private static readonly Assembly Infrastructure = typeof(MediCore.Infrastructure.DependencyInjection).Assembly;
    private static readonly Assembly Api = typeof(Program).Assembly;

    private static IReadOnlyList<string> References(Assembly assembly) =>
        assembly.GetReferencedAssemblies().Select(a => a.Name!).ToList();

    [Fact]
    public void Domain_depends_on_nothing_but_the_base_library()
    {
        var references = References(Domain);
        references.ShouldNotContain(r => r.StartsWith("MediCore.", StringComparison.Ordinal));
        references.ShouldNotContain(r => r.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));
        references.ShouldNotContain(r => r.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));
    }

    [Fact]
    public void Application_depends_only_on_Domain_and_provider_neutral_EF_Core()
    {
        var references = References(Application);
        references.Where(r => r.StartsWith("MediCore.", StringComparison.Ordinal)).ShouldBe(["MediCore.Domain"]);
        references.ShouldNotContain("Microsoft.EntityFrameworkCore.SqlServer");
        references.ShouldNotContain(r => r.StartsWith("Microsoft.Data.SqlClient", StringComparison.Ordinal));
        references.ShouldNotContain(r => r.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));
    }

    [Fact]
    public void Infrastructure_does_not_depend_on_the_Api()
    {
        var references = References(Infrastructure).Where(r => r.StartsWith("MediCore.", StringComparison.Ordinal)).Order();
        references.ShouldBe(["MediCore.Application", "MediCore.Domain"]);
    }

    [Fact]
    public void Entities_do_not_expose_public_setters()
    {
        static bool IsEntity(Type type)
        {
            for (var t = type.BaseType; t is not null; t = t.BaseType)
            {
                if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(MediCore.Domain.Common.Entity<>))
                {
                    return true;
                }
            }

            return typeof(MediCore.Domain.Common.IHasRowVersion).IsAssignableFrom(type) || typeof(MediCore.Domain.Common.ISoftDelete).IsAssignableFrom(type);
        }

        var entities = Domain.GetTypes().Where(t => t.IsClass && !t.IsAbstract && IsEntity(t)).ToList();
        entities.Count.ShouldBeGreaterThan(15);

        var offenders = entities
            .SelectMany(t => t.GetProperties().Where(p => p.SetMethod?.IsPublic == true).Select(p => $"{t.Name}.{p.Name}"))
            .ToList();

        offenders.ShouldBeEmpty("entities change state through methods, never public setters");
    }

    [Fact]
    public void Every_controller_action_carries_exactly_one_guard()
    {
        var problems = new List<string>();
        foreach (var controller in Api.GetTypes().Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract))
        {
            if (controller.GetCustomAttributes<AuthorizeAttribute>(true).Any() || controller.GetCustomAttributes<AllowAnonymousAttribute>(true).Any())
            {
                problems.Add($"{controller.Name}: guards belong on actions, not the controller class");
            }

            foreach (var action in controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly))
            {
                // The admin portal's actions carry [PlatformUser] or [PlatformSelf] instead (docs/20 §8).
                var guards = action.GetCustomAttributes<HasPermissionAttribute>().Count()
                    + action.GetCustomAttributes<AuthenticatedAttribute>().Count()
                    + action.GetCustomAttributes<AllowAnonymousAttribute>().Count()
                    + action.GetCustomAttributes<PlatformUserAttribute>().Count()
                    + action.GetCustomAttributes<PlatformSelfAttribute>().Count()
                    + action.GetCustomAttributes<PortalPatientAttribute>().Count()
                    + action.GetCustomAttributes<PortalSelfAttribute>().Count();
                if (guards != 1)
                {
                    problems.Add($"{controller.Name}.{action.Name}: {guards} guards");
                }
            }
        }

        problems.ShouldBeEmpty();
    }

    [Fact]
    public void An_unknown_permission_code_cannot_even_be_declared() =>
        Should.Throw<ArgumentException>(() => new HasPermissionAttribute("Sale.Teleport"));
}

public sealed class RouteGuardAuditTests
{
    private static RouteEndpoint Endpoint(string pattern, params object[] metadata) =>
        new(_ => Task.CompletedTask, RoutePatternFactory.Parse(pattern), 0, new EndpointMetadataCollection(metadata), pattern);

    private sealed class Source(params Endpoint[] endpoints) : EndpointDataSource
    {
        public override IReadOnlyList<Endpoint> Endpoints { get; } = endpoints;

        public override IChangeToken GetChangeToken() => new CancellationChangeToken(CancellationToken.None);
    }

    [Fact]
    public void Guarded_endpoints_pass() =>
        RouteGuardAudit.FindViolations([new Source(
            Endpoint("/a", new HasPermissionAttribute("User.View")),
            Endpoint("/b", new AuthenticatedAttribute()),
            Endpoint("/c", new AllowAnonymousAttribute()))]).ShouldBeEmpty();

    [Fact]
    public void An_unguarded_endpoint_fails_the_audit() =>
        RouteGuardAudit.FindViolations([new Source(Endpoint("/open"))]).Single().ShouldContain("no guard");

    [Fact]
    public void Conflicting_guards_fail_the_audit() =>
        RouteGuardAudit.FindViolations([new Source(Endpoint("/both", new AllowAnonymousAttribute(), new HasPermissionAttribute("User.View")))])
            .Single().ShouldContain("exactly one");

    [Fact]
    public void A_plain_authorize_attribute_fails_the_audit() =>
        RouteGuardAudit.FindViolations([new Source(Endpoint("/plain", new HasPermissionAttribute("User.View"), new AuthorizeAttribute()))])
            .Single().ShouldContain("plain [Authorize]");
}
