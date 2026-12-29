using MediCore.Api.Envelope;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Tenancy;
using Microsoft.Extensions.Options;
using Serilog;
using Serilog.Context;

namespace MediCore.Api.Tenancy;

/// <summary>
/// The tenant resolver (docs/20 §3): what the address of the request is, and which clinic. It keeps
/// every API where it belongs — the portal's on <c>admin.{domain}</c>, a clinic's on the clinic's
/// address — and closes a suspended or cancelled clinic, sign-in included. With one clinic per
/// installation it only hides the portal's API.
/// </summary>
public sealed class TenantResolutionMiddleware(RequestDelegate next, IOptions<PlatformOptions> options)
{
    public async Task InvokeAsync(HttpContext context, TenantContext tenant, IDiagnosticContext diagnostics)
    {
        var platform = options.Value;
        var path = context.Request.Path;
        if (!platform.IsMulti)
        {
            if (path.StartsWithSegments("/api/platform"))
            {
                await RefuseAsync(context, StatusCodes.Status404NotFound, ErrorCodes.NotFound, "No such endpoint.");
                return;
            }

            await next(context);
            return;
        }

        var (kind, code) = Classify(context.Request.Host.Host, platform.BaseDomain);
        TenantInfo? clinic = null;
        if (kind == HostKind.Clinic)
        {
            // Resolved here, never with one clinic per installation: it needs the platform database.
            var directory = context.RequestServices.GetRequiredService<IClinicDirectory>();
            clinic = await directory.FindAsync(code!, context.RequestAborted);
            kind = clinic is null ? HostKind.Unknown : HostKind.Clinic;
        }

        tenant.Set(kind, clinic);
        var label = clinic?.Code ?? kind.ToString().ToLowerInvariant();
        diagnostics.Set("Clinic", label);
        using (LogContext.PushProperty("Clinic", label))
        {
            // What a payment provider sends (docs/20 §7) belongs to no one address: its webhooks reach the
            // portal's and a clinic's alike, and what settles it is the signature, not where it arrived.
            if (path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/public") && !path.StartsWithSegments("/api/payments"))
            {
                if (path.StartsWithSegments("/api/platform"))
                {
                    if (kind != HostKind.Platform)
                    {
                        await RefuseAsync(context, StatusCodes.Status404NotFound, ErrorCodes.NotFound, "No such endpoint.");
                        return;
                    }
                }
                else if (kind == HostKind.Unknown)
                {
                    await RefuseAsync(context, StatusCodes.Status404NotFound, ErrorCodes.ClinicNotFound, "No clinic has this address.");
                    return;
                }
                else if (kind != HostKind.Clinic)
                {
                    await RefuseAsync(context, StatusCodes.Status404NotFound, ErrorCodes.NotFound, "No such endpoint.");
                    return;
                }
                else if (!clinic!.IsOpen)
                {
                    var suspended = clinic.Status == ClinicStatus.Suspended;
                    await RefuseAsync(
                        context,
                        StatusCodes.Status403Forbidden,
                        suspended ? ErrorCodes.ClinicSuspended : ErrorCodes.ClinicClosed,
                        suspended ? "This clinic is suspended." : "This clinic is closed.",
                        new Dictionary<string, object?> { ["contact"] = clinic.ClosedClinicContact });
                    return;
                }
            }

            await next(context);
        }
    }

    /// <summary>The kind of address, and the clinic's code when it is one (docs/20 §1).</summary>
    public static (HostKind Kind, string? Code) Classify(string host, string baseDomain)
    {
        var name = host.Trim().TrimEnd('.').ToLowerInvariant();
        var domain = baseDomain.Trim().TrimEnd('.').ToLowerInvariant();
        if (name == domain || name == "www." + domain)
        {
            // The public website (docs/24); "go to your clinic" keeps app.{domain} to itself.
            return (HostKind.Public, null);
        }

        if (!name.EndsWith("." + domain, StringComparison.Ordinal))
        {
            return (HostKind.Unknown, null);
        }

        var label = name[..^(domain.Length + 1)];
        return label switch
        {
            "admin" => (HostKind.Platform, null),
            "app" => (HostKind.Finder, null),
            _ when label.Contains('.', StringComparison.Ordinal) || ClinicCode.Problem(label) is not null => (HostKind.Unknown, null),
            _ => (HostKind.Clinic, label),
        };
    }

    private static Task RefuseAsync(HttpContext context, int status, string code, string message, IReadOnlyDictionary<string, object?>? meta = null) =>
        ErrorResponses.WriteAsync(context, ErrorResponses.For(status, code, message, context, meta));
}

/// <summary>
/// A clinic whose plan is unpaid past the grace is read-only (docs/20 §3): reads work, and every
/// change is refused — except the endpoints marked <see cref="AllowedWhenReadOnlyAttribute"/>.
/// </summary>
public sealed class ReadOnlyClinicMiddleware(RequestDelegate next)
{
    public Task InvokeAsync(HttpContext context, ITenantContext tenant)
    {
        if (tenant.Clinic is { Status: ClinicStatus.ReadOnly }
            && context.Request.Path.StartsWithSegments("/api")
            && !HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method) && !HttpMethods.IsOptions(context.Request.Method)
            && context.GetEndpoint()?.Metadata.GetMetadata<AllowedWhenReadOnlyAttribute>() is null)
        {
            return ErrorResponses.WriteAsync(context, ErrorResponses.For(
                StatusCodes.Status403Forbidden,
                ErrorCodes.ClinicReadOnly,
                "This clinic is read-only because its plan is unpaid. Contact Medzivo to pay it.",
                context));
        }

        return next(context);
    }
}

/// <summary>/health/ready: the one database answers — or, with many clinics, the platform database (docs/20 §9).</summary>
public sealed class DatabaseHealthCheck(IServiceProvider services, IOptions<PlatformOptions> options) : Microsoft.Extensions.Diagnostics.HealthChecks.IHealthCheck
{
    public async Task<Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult> CheckHealthAsync(
        Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        Microsoft.EntityFrameworkCore.DbContext db = options.Value.IsMulti
            ? services.GetRequiredService<Infrastructure.Platform.PlatformDbContext>()
            : services.GetRequiredService<Infrastructure.Persistence.AppDbContext>();
        return await db.Database.CanConnectAsync(cancellationToken)
            ? Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult.Healthy()
            : new Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult(context.Registration.FailureStatus, "The database cannot be reached.");
    }
}

/// <summary>A POST (or PUT) that changes nothing — or only signs someone in or out — still allowed on a read-only clinic.</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class AllowedWhenReadOnlyAttribute : Attribute;

