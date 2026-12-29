using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Posting;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Infrastructure.Audit;
using MediCore.Infrastructure.Files;
using MediCore.Infrastructure.Identity;
using MediCore.Infrastructure.Jobs;
using MediCore.Infrastructure.Persistence;
using MediCore.Infrastructure.Persistence.Seed;
using MediCore.Infrastructure.Platform;
using MediCore.Infrastructure.Posting;
using MediCore.Infrastructure.Tenancy;
using MediCore.Infrastructure.Time;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;

namespace MediCore.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<JwtOptions>().Bind(configuration.GetSection(JwtOptions.Section)).ValidateDataAnnotations().ValidateOnStart();
        services.AddOptions<PasswordHashingOptions>().Bind(configuration.GetSection(PasswordHashingOptions.Section));
        services.AddOptions<SeedOptions>().Bind(configuration.GetSection(SeedOptions.Section));
        services.AddOptions<PlatformOptions>().Bind(configuration.GetSection(PlatformOptions.Section)).ValidateOnStart();
        services.AddSingleton<IValidateOptions<PlatformOptions>, PlatformOptionsValidator>();
        services.AddOptions<AuthenticatorOptions>().Bind(configuration.GetSection(AuthenticatorOptions.Section));
        services.AddOptions<AdoptOptions>().Bind(configuration.GetSection(AdoptOptions.Section));

        // The clinic of each scope (docs/20 §3): set by the tenant resolver, a job or the provisioner.
        services.AddScoped<TenantContext>();
        services.AddScoped<BranchScope>();
        services.AddScoped<IFileLinks, FileLinks>();
        services.AddScoped<ITenantContext>(sp => sp.GetRequiredService<TenantContext>());

        // The connection string is read when the context is first created, from the final
        // configuration (so hosts and tests can override it after registration). With many clinics
        // it is the clinic's own database, on the server of ConnectionStrings:Default.
        services.AddDbContext<AppDbContext>((provider, options) =>
        {
            var connectionString = provider.GetRequiredService<IConfiguration>().GetConnectionString("Default");
            if (string.IsNullOrWhiteSpace(connectionString))
            {
                throw new InvalidOperationException("Connection string 'Default' is not configured (ConnectionStrings:Default).");
            }

            var tenant = provider.GetRequiredService<ITenantContext>();
            if (tenant.IsMultiTenant)
            {
                // No clinic (the portal, the finder, the startup checks): the context can be built —
                // services that take it can be — but never opened (NoClinicConnectionInterceptor).
                connectionString = new NpgsqlConnectionStringBuilder(connectionString) { Database = tenant.Clinic?.DatabaseName ?? NoClinicConnectionInterceptor.Catalog }.ConnectionString;
                if (tenant.Clinic is null)
                {
                    options.AddInterceptors(NoClinicConnectionInterceptor.Instance);
                }
            }

            options
                .UseNpgsql(connectionString, sql => sql.CommandTimeout(60))
                .ConfigureWarnings(warnings => warnings
                    // Required navigations to soft-deletable principals (User → Role) are safe here: a
                    // role or employee in use can never be soft-deleted (guard rails in the services).
                    .Ignore(CoreEventId.PossibleIncorrectRequiredNavigationWithQueryFilterInteractionWarning));
        });
        services.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<AppDbContext>());

        // The platform database (docs/20 §5); opened only in Multi mode.
        services.AddDbContext<PlatformDbContext>((provider, options) =>
        {
            var connectionString = provider.GetRequiredService<IConfiguration>().GetConnectionString("Platform");
            if (string.IsNullOrWhiteSpace(connectionString))
            {
                throw new InvalidOperationException("Connection string 'Platform' is not configured (ConnectionStrings:Platform); Platform:Mode=Multi needs it.");
            }

            options.UseNpgsql(connectionString, sql => sql.CommandTimeout(60).MigrationsHistoryTable(PlatformDbContext.MigrationsHistoryTable, "platform"));
        });
        services.AddScoped<IPlatformDbContext>(sp => sp.GetRequiredService<PlatformDbContext>());
        services.AddScoped<IClinicDirectory, ClinicDirectory>();
        services.AddScoped<IClinicProvisioner, ClinicProvisioner>();
        services.AddSingleton<IPlatformTokenService, PlatformTokenService>();
        services.AddSingleton<IAuthenticatorService, AuthenticatorService>();
        services.AddScoped<IPlatformSessions, PlatformSessions>();

        // Nobody from the portal, unless the host knows better (the API registers the request's).
        services.TryAddScoped<ICurrentPlatformUser, NoPlatformUser>();

        services.AddSingleton<IPasswordHasher, Argon2PasswordHasher>();
        services.AddSingleton<ITokenService, JwtTokenService>();
        services.AddScoped<IPermissionCache, PermissionCache>();
        services.AddScoped<IUserSessionCache, UserSessionCache>();
        services.AddScoped<ISessionRegistry, SessionRegistry>();
        services.AddScoped<ICurrentPermissions, CurrentPermissions>();
        services.AddScoped<IAuditWriter, AuditWriter>();
        services.AddScoped<IDocumentNumberGenerator, DocumentNumberGenerator>();
        services.AddScoped<IRowLocks, RowLocks>();
        services.AddScoped<IBusinessClock, BusinessClock>();

        // Files belong to the clinic of the scope (docs/20 §4), kept on this server, in the platform's
        // storage, or in the clinic's own bucket (docs/26).
        services.AddOptions<FileStorageOptions>().Bind(configuration.GetSection(FileStorageOptions.Section));
        services.AddSingleton<IStorageSecrets, StorageSecrets>();
        services.AddSingleton<IObjectStorage>(_ => new S3ObjectStorage());
        services.AddScoped<IStorageConnectors, StorageConnectors>();
        services.AddScoped<IClinicFilePlaces, ClinicFilePlaces>();
        services.AddScoped<ClinicFiles>();
        services.AddScoped<IFileStorage, MediaFileStorage>();
        services.AddScoped<IPrivateFileStorage, PrivateFileStorage>();
        services.AddScoped<LocalFileMover>();
        services.AddHostedService<FileMoveJob>();
        services.AddSingleton<ISpreadsheetReader, SpreadsheetReader>();
        services.AddSingleton<ISpreadsheetWriter, SpreadsheetWriter>();
        services.AddScoped<DatabaseSeeder>();

        // The one mailbox MediCore sends from (docs/29 §1), set up in the admin portal.
        services.AddSingleton<IEmailSecrets, Email.EmailSecrets>();
        services.AddSingleton<IEmailSender, Email.SmtpEmailSender>();

        // Backups of the estate, to the platform's own storage, another connector, Google Drive or OneDrive (docs/25).
        services.AddOptions<Backups.BackupOptions>().Bind(configuration.GetSection(Backups.BackupOptions.Section));
        services.AddHttpClient(Backups.OAuthBackupDestination.HttpClientName, client => client.Timeout = TimeSpan.FromMinutes(30));
        services.AddSingleton<IBackupSecrets, Backups.BackupSecrets>();
        services.AddSingleton<IDatabaseBackupWriter, Backups.PgDumpBackupWriter>();
        services.AddSingleton<IClinicFilesArchiver, Backups.ClinicFilesArchiver>();
        services.AddSingleton<Backups.ConnectorBackupDestination>();
        services.AddSingleton<Backups.GoogleDriveBackupDestination>();
        services.AddSingleton<Backups.OneDriveBackupDestination>();
        services.AddSingleton<IBackupDestinationClient>(sp => sp.GetRequiredService<Backups.ConnectorBackupDestination>());
        services.AddSingleton<IBackupDestinationClient>(sp => sp.GetRequiredService<Backups.GoogleDriveBackupDestination>());
        services.AddSingleton<IBackupDestinationClient>(sp => sp.GetRequiredService<Backups.OneDriveBackupDestination>());
        services.AddSingleton<IBackupOAuthProvider>(sp => sp.GetRequiredService<Backups.GoogleDriveBackupDestination>());
        services.AddSingleton<IBackupOAuthProvider>(sp => sp.GetRequiredService<Backups.OneDriveBackupDestination>());
        services.AddScoped<Backups.BackupRunner>();

        services.AddHostedService<TokenCleanupJob>();
        services.AddHostedService<ClinicStatusJob>();
        services.AddHostedService<BackupJob>();
        services.AddHostedService<ReportScheduleJob>();
        return services;
    }

    /// <summary>
    /// Applies pending migrations (when enabled) and runs the idempotent seed — of the one database,
    /// or, with many clinics, of the platform database and then every clinic's (docs/20 §5).
    /// </summary>
    public static async Task InitializeDatabaseAsync(this IServiceProvider services, bool migrate, CancellationToken cancellationToken = default)
    {
        if (services.GetRequiredService<IOptions<PlatformOptions>>().Value.IsMulti)
        {
            await PlatformDatabase.InitializeAsync(services, migrate, cancellationToken);
            return;
        }

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(DependencyInjection));
        if (migrate)
        {
            var pending = (await db.Database.GetPendingMigrationsAsync(cancellationToken)).ToList();
            if (pending.Count > 0)
            {
                logger.LogInformation("Applying {Count} database migration(s): {Migrations}", pending.Count, string.Join(", ", pending));
                await db.Database.MigrateAsync(cancellationToken);
            }
        }

        await scope.ServiceProvider.GetRequiredService<DatabaseSeeder>().SeedAsync(cancellationToken);
    }
}

/// <summary>
/// With many clinics, a scope without one may build a clinic's context but never open it: every
/// attempt to connect fails loudly rather than reach some database by mistake (docs/20 §4).
/// </summary>
public sealed class NoClinicConnectionInterceptor : Microsoft.EntityFrameworkCore.Diagnostics.DbConnectionInterceptor
{
    public const string Catalog = "__no_clinic__";

    public static readonly NoClinicConnectionInterceptor Instance = new();

    public override InterceptionResult ConnectionOpening(System.Data.Common.DbConnection connection, ConnectionEventData eventData, InterceptionResult result) =>
        throw Refused();

    public override ValueTask<InterceptionResult> ConnectionOpeningAsync(System.Data.Common.DbConnection connection, ConnectionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default) =>
        throw Refused();

    private static InvalidOperationException Refused() => new("This request has no clinic, so no clinic's database can be opened.");
}

/// <summary>No platform user: jobs, the deploy's database step, and hosts without the portal.</summary>
public sealed class NoPlatformUser : ICurrentPlatformUser
{
    public int? UserId => null;

    public string? Email => null;

    public string? IpAddress => null;
}

/// <summary>Multi mode needs its domain and a clinic database template with {code} (docs/20 §2).</summary>
public sealed class PlatformOptionsValidator : IValidateOptions<PlatformOptions>
{
    public ValidateOptionsResult Validate(string? name, PlatformOptions options)
    {
        if (!options.IsMulti)
        {
            return ValidateOptionsResult.Success;
        }

        var problems = new List<string>();
        if (string.IsNullOrWhiteSpace(options.BaseDomain) || options.BaseDomain.Contains('/', StringComparison.Ordinal) || options.BaseDomain.StartsWith('.'))
        {
            problems.Add("Platform:BaseDomain must be a domain such as medicore.local (localhost in development).");
        }

        if (!options.ClinicDatabase.Contains("{code}", StringComparison.Ordinal))
        {
            problems.Add("Platform:ClinicDatabase must contain {code}.");
        }

        if (!options.ClinicUrl.Contains("{code}", StringComparison.Ordinal))
        {
            problems.Add("Platform:ClinicUrl must contain {code}.");
        }

        return problems.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(problems);
    }
}
