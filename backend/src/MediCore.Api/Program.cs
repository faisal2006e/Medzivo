using MediCore.Api.Authorization;
using MediCore.Api.Envelope;
using MediCore.Api.Middleware;
using MediCore.Api.Security;
using MediCore.Api.Tenancy;
using MediCore.Application;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Json;
using MediCore.Application.Common.Reports;
using MediCore.Domain.Common;
using MediCore.Infrastructure;
using MediCore.Infrastructure.Files;
using MediCore.Infrastructure.Identity;
using MediCore.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Options;
using Scalar.AspNetCore;
using Serilog;

var builder = WebApplication.CreateBuilder(args);

// On a clinic PC the API runs as a Windows service (infra/windows, docs/guides/install-windows.md);
// elsewhere, and from a console, this does nothing.
builder.Host.UseWindowsService(options => options.ServiceName = "MediCore");

// No "Server: Kestrel" header: responses do not advertise what they run on (ASVS 14.3.3).
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

builder.Host.UseSerilog((context, services, logger) => logger
    .ReadFrom.Configuration(context.Configuration)
    .ReadFrom.Services(services)
    .Enrich.FromLogContext());

builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentUser, HttpCurrentUser>();
builder.Services.AddScoped<MediCore.Application.Features.Platform.ICurrentPlatformUser, HttpCurrentPlatformUser>();
builder.Services.AddScoped<MediCore.Application.Features.Portal.ICurrentPatient, HttpCurrentPatient>();
builder.Services.AddMediCoreAuth(builder.Configuration);

builder.Services
    .AddControllers(options =>
    {
        options.Filters.Add<ValidationFilter>();
        options.Filters.Add<EnvelopeResultFilter>();
    })
    .AddJsonOptions(options => MediCoreJson.Configure(options.JsonSerializerOptions))
    .ConfigureApiBehaviorOptions(options =>
    {
        options.InvalidModelStateResponseFactory = ErrorResponses.InvalidModelState;

        // Upload endpoints must still answer 401/403 (and then 400, not 404) to a request that is not multipart.
        options.SuppressConsumesConstraintForFormFileParameters = true;
    });
builder.Services.ConfigureHttpJsonOptions(options => MediCoreJson.Configure(options.SerializerOptions));

builder.Services.AddExceptionHandler<MediCoreExceptionHandler>();
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi(options => options.AddDocumentTransformer((document, _, _) =>
{
    // Lets the Scalar UI (development) call protected endpoints with a pasted access token.
    document.Components ??= new Microsoft.OpenApi.OpenApiComponents();
    document.Components.SecuritySchemes ??= new Dictionary<string, Microsoft.OpenApi.IOpenApiSecurityScheme>();
    document.Components.SecuritySchemes["Bearer"] = new Microsoft.OpenApi.OpenApiSecurityScheme
    {
        Type = Microsoft.OpenApi.SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        Description = "Access token from POST /api/auth/login",
    };
    document.Security = [new Microsoft.OpenApi.OpenApiSecurityRequirement { [new Microsoft.OpenApi.OpenApiSecuritySchemeReference("Bearer", document)] = [] }];
    return Task.CompletedTask;
}));
// The one database, or with many clinics the platform database (docs/20 §9).
builder.Services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database", tags: ["ready"]);

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
{
    if (allowedOrigins.Length > 0)
    {
        policy.WithOrigins(allowedOrigins).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
    }
}));

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    var trustedProxies = builder.Configuration.GetSection("ForwardedHeaders:KnownProxies").Get<string[]>() ?? [];
    foreach (var proxy in trustedProxies)
    {
        options.KnownProxies.Add(System.Net.IPAddress.Parse(proxy));
    }

    // A proxy whose address is not fixed (a container network): trust its whole subnet, e.g. 172.16.0.0/12.
    foreach (var network in builder.Configuration.GetSection("ForwardedHeaders:KnownNetworks").Get<string[]>() ?? [])
    {
        options.KnownIPNetworks.Add(System.Net.IPNetwork.Parse(network));
    }
});

var app = builder.Build();

// The development signing key is in the repository: it must never sign a real clinic's tokens.
if (!app.Environment.IsDevelopment()
    && app.Services.GetRequiredService<IOptions<JwtOptions>>().Value.SigningKey is var signingKey
    && (signingKey.Contains("change-me", StringComparison.OrdinalIgnoreCase) || signingKey.Contains("development-only", StringComparison.OrdinalIgnoreCase)))
{
    throw new InvalidOperationException(
        "Jwt:SigningKey is the development key. Set a secret key of at least 32 characters (environment variable Jwt__SigningKey).");
}

// Fail fast: a broken grid definition, report catalogue or unguarded endpoint stops the app booting.
_ = app.Services.GetRequiredService<GridRegistry>();
using (var scope = app.Services.CreateScope())
{
    ReportCatalogValidator.Validate(scope.ServiceProvider.GetServices<IReport>());
}

app.UseForwardedHeaders();
app.UseMiddleware<CorrelationIdMiddleware>();

// Outside the exception handler, so each request is logged once with its FINAL status (a refused
// login is a 401 line, not an error with a stack trace).
app.UseSerilogRequestLogging();
app.UseExceptionHandler();

// Which clinic — or the admin portal — this request is for (docs/20 §3); everything after it knows.
app.UseMiddleware<TenantResolutionMiddleware>();
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}

app.UseMiddleware<SecurityHeadersMiddleware>();

// Uploaded media (the logo, letter-pad pictures) — public, and cacheable forever: every upload gets a new
// random name. Each clinic's address serves its own files only (docs/20 §4), wherever they are kept (docs/26).
app.UseMiddleware<MediaMiddleware>();

// The built SPA is copied into wwwroot at publish time; in development Vite serves it instead.
// Hashed bundles are cacheable forever; the page, the service worker and the rest are checked on
// every load, so a deploy reaches browsers at once (docs/22 §2).
var hostsSpa = !string.IsNullOrEmpty(app.Environment.WebRootPath) && Directory.Exists(app.Environment.WebRootPath);
var spaFiles = new StaticFileOptions
{
    OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = context.Context.Request.Path.StartsWithSegments("/assets")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
};
if (hostsSpa)
{
    app.UseDefaultFiles();
    app.UseStaticFiles(spaFiles);
}

app.UseCors();
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

// A clinic unpaid past the grace reads, and changes nothing (docs/20 §3).
app.UseMiddleware<ReadOnlyClinicMiddleware>();

app.MapControllers();
app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false }).AllowAnonymous();
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = check => check.Tags.Contains("ready") }).AllowAnonymous();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi().AllowAnonymous();
    app.MapScalarApiReference().AllowAnonymous();
}

// Unknown API routes get an envelope 404; everything else is the SPA (client-side routing).
app.MapFallback("/api/{**path}", (HttpContext http) =>
    Results.Json(ErrorResponses.For(StatusCodes.Status404NotFound, ErrorCodes.NotFound, "No such endpoint.", http), statusCode: StatusCodes.Status404NotFound))
    .AllowAnonymous();

// No endpoint may match /media: static files only serve requests that no endpoint claimed. The
// SPA fallback below matches non-file paths only, so a missing image stays a plain 404.
if (hostsSpa)
{
    app.MapFallbackToFile("index.html", spaFiles).AllowAnonymous();
}

RouteGuardAudit.AssertEveryRouteIsGuarded(app, app.Logger);

if (app.Configuration.GetValue("Database:InitializeOnStartup", true))
{
    await app.Services.InitializeDatabaseAsync(migrate: app.Configuration.GetValue("Database:MigrateOnStartup", true));
}

// `--Database:InitializeOnly=true`: migrate and seed, then exit — how the installer creates the
// database, and how an upgrade migrates it before the service starts again.
if (app.Configuration.GetValue("Database:InitializeOnly", false))
{
    app.Logger.LogInformation("The database is ready; exiting (Database:InitializeOnly).");
    return;
}

await app.RunAsync();

/// <summary>Entry point, visible to WebApplicationFactory in the API tests.</summary>
public partial class Program;
