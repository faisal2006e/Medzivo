using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Settings;
using MediCore.Domain.Audit;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Platform;
using MediCore.Domain.Settings;
using MediCore.Infrastructure.Persistence;
using MediCore.Infrastructure.Persistence.Seed;
using MediCore.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;

namespace MediCore.Infrastructure.Platform;

/// <summary>
/// Clinics' databases (docs/20 §6). Each piece of work runs in a scope of its own whose clinic is the
/// one being worked on, so the clinic's AppDbContext, seeder and settings are exactly a single
/// installation's — run as "system", never as whoever asked.
/// </summary>
public sealed class ClinicProvisioner(IServiceScopeFactory scopes, IConfiguration configuration, IOptions<PlatformOptions> platform, ILogger<ClinicProvisioner> logger) : IClinicProvisioner
{
    public async Task<bool> DatabaseExistsAsync(string databaseName, CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(ServerConnectionString("postgres"));
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM pg_database WHERE datname = @name";
        command.Parameters.Add(new NpgsqlParameter("name", databaseName));
        return await command.ExecuteScalarAsync(cancellationToken) is not (null or DBNull);
    }

    public async Task<string> CreateAsync(TenantInfo clinic, string businessName, CancellationToken cancellationToken = default)
    {
        var password = OneTimePasswords.New();
        try
        {
            await InClinicScopeAsync(clinic, async services =>
            {
                // Migrate creates the database: the same schema as any installation.
                await services.GetRequiredService<AppDbContext>().Database.MigrateAsync(cancellationToken);
                await services.GetRequiredService<DatabaseSeeder>().SeedAsync(password, cancellationToken);
                var settings = services.GetRequiredService<SettingsService>();
                var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
                await settings.ReplaceAsync(business with { Name = businessName.Trim() }, cancellationToken);

                // Its country decides its currency, dates and time zone, until the clinic says otherwise.
                var regional = services.GetRequiredService<RegionalService>();
                await regional.UpdateAsync(await regional.DefaultsAsync(platform.Value.Country, cancellationToken), cancellationToken);
            });
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Creating the database {Database} for the clinic {Code} failed; it is dropped", clinic.DatabaseName, clinic.Code);
            await DropAsync(clinic.DatabaseName, CancellationToken.None);
            throw;
        }

        logger.LogInformation("Created the database {Database} for the clinic {Code}", clinic.DatabaseName, clinic.Code);
        return password;
    }

    public Task AdoptAsync(TenantInfo clinic, CancellationToken cancellationToken = default) =>
        InClinicScopeAsync(clinic, async services =>
        {
            var db = services.GetRequiredService<AppDbContext>();
            var pending = (await db.Database.GetPendingMigrationsAsync(cancellationToken)).ToList();
            if (pending.Count > 0)
            {
                logger.LogInformation("Clinic {Code}: applying {Count} migration(s) to {Database}", clinic.Code, pending.Count, clinic.DatabaseName);
                await db.Database.MigrateAsync(cancellationToken);
            }

            await services.GetRequiredService<DatabaseSeeder>().SeedAsync(cancellationToken);
        });

    public async Task DropAsync(string databaseName, CancellationToken cancellationToken = default)
    {
        await using (var stale = new NpgsqlConnection(ServerConnectionString(databaseName)))
        {
            NpgsqlConnection.ClearPool(stale);
        }

        await using var connection = new NpgsqlConnection(ServerConnectionString("postgres"));
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        // A name cannot be a parameter here: it is quoted, and it comes from Platform:ClinicDatabase and a checked code.
#pragma warning disable CA2100
        command.CommandText = $"DROP DATABASE IF EXISTS \"{databaseName.Replace("\"", "\"\"", StringComparison.Ordinal)}\" WITH (FORCE)";
#pragma warning restore CA2100
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<ClinicUsage> ReadUsageAsync(TenantInfo clinic, CancellationToken cancellationToken = default)
    {
        ClinicUsage? usage = null;
        await InClinicScopeAsync(clinic, async services =>
        {
            var db = services.GetRequiredService<AppDbContext>();
            var since = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-30));
            var visits = db.Encounters.AsNoTracking().Where(e => e.Status != EncounterStatus.Cancelled);
            var sizeMb = await db.Database.SqlQueryRaw<decimal>("SELECT ROUND(pg_database_size(current_database()) / 1048576.0, 1) AS \"Value\"").SingleAsync(cancellationToken);
            usage = new ClinicUsage(
                await db.Branches.CountAsync(l => l.IsActive, cancellationToken),
                await db.Doctors.CountAsync(d => d.IsActive, cancellationToken),
                await db.Users.CountAsync(u => u.IsActive && !u.IsSupport, cancellationToken),
                await db.Patients.CountAsync(cancellationToken),
                await visits.CountAsync(e => e.VisitDate >= since, cancellationToken),
                await visits.MaxAsync(e => (DateTime?)e.StartedAt, cancellationToken),
                sizeMb);
        });
        return usage!;
    }

    public async Task<SuperAdminReset> ResetSuperAdminPasswordAsync(TenantInfo clinic, string requestedBy, CancellationToken cancellationToken = default)
    {
        var password = OneTimePasswords.New();
        string? username = null;
        await InClinicScopeAsync(clinic, async services =>
        {
            var db = services.GetRequiredService<AppDbContext>();
            var user = await db.Users
                .Where(u => !u.IsSupport && u.Role.IsSystem && u.Role.Name == Role.SuperAdminName)
                .OrderBy(u => u.Username == ClinicService.AdminUsername ? 0 : 1).ThenBy(u => u.Id)
                .FirstOrDefaultAsync(cancellationToken)
                ?? throw new NotFoundException("This clinic has no Super Admin to reset.");

            var now = services.GetRequiredService<TimeProvider>().GetUtcNow().UtcDateTime;
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            user.SetPassword(services.GetRequiredService<IPasswordHasher>().Hash(password), mustChangePassword: true);
            user.Activate();
            // Signed out everywhere: every live refresh token goes (the stamp above ends access tokens).
            await db.RefreshTokens
                .Where(t => t.UserId == user.Id && t.RevokedAt == null)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, RefreshTokenRevocationReasons.PasswordChanged), cancellationToken);
            services.GetRequiredService<IAuditWriter>().Log(new AuditEvent(AuditActions.PasswordReset, "Users")
            {
                EntityName = nameof(User),
                RecordId = Lookup.Id(user.Id),
                UserName = $"Medzivo support ({requestedBy})",
                NewValues = new { via = "Medzivo admin portal", mustChangePassword = true },
            });
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            services.GetRequiredService<IUserSessionCache>().Invalidate(user.Id);
            username = user.Username;
        });

        logger.LogWarning("Reset the password of {Username} in the clinic {Code}, for {RequestedBy}", username, clinic.Code, requestedBy);
        return new SuperAdminReset(username!, password);
    }

    public Task CloseSupportAccessAsync(TenantInfo clinic, SupportVisitEnd visit, CancellationToken cancellationToken = default) =>
        InClinicScopeAsync(clinic, async services =>
        {
            var db = services.GetRequiredService<AppDbContext>();
            var now = services.GetRequiredService<TimeProvider>().GetUtcNow().UtcDateTime;
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            var account = await SupportAccount.CloseAsync(db, services.GetRequiredService<IUserSessionCache>(), now, visit.SignIn, visit.LeaveAccountOn, cancellationToken);
            if (account is not null)
            {
                // Whoever ended it is named; the clinic's own admin doing it here is the caller of this request.
                services.GetRequiredService<IAuditWriter>().Log(new AuditEvent(AuditActions.SupportSessionEnded, SupportAccount.Module)
                {
                    EntityName = nameof(Domain.Platform.SupportSession),
                    RecordId = visit.VisitId.ToString(System.Globalization.CultureInfo.InvariantCulture),
                    UserName = visit.EndedBy,
                    NewValues = new { staff = visit.StaffName, email = visit.StaffEmail, endedBy = visit.EndedBy },
                });
                await db.SaveChangesAsync(cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);
            logger.LogInformation("Medzivo Support visit {Visit} in the clinic {Code} is over ({EndedBy})", visit.VisitId, clinic.Code, visit.EndedBy);
        });

    public async Task<byte[]?> ReadClinicFileAsync(TenantInfo clinic, string reference, int maxBytes, CancellationToken cancellationToken = default)
    {
        byte[]? content = null;
        await InClinicScopeAsync(clinic, async services =>
        {
            var files = services.GetRequiredService<IPrivateFileStorage>();
            await using var stream = await files.OpenReadAsync(reference, cancellationToken);
            if (stream is null)
            {
                return;
            }

            // Read here, inside the clinic's scope, and hand back bytes: the scope closes on the way out.
            using var buffer = new MemoryStream();
            await stream.CopyToAsync(buffer, cancellationToken);
            content = buffer.Length <= maxBytes ? buffer.ToArray() : null;
        });
        return content;
    }

    private async Task InClinicScopeAsync(TenantInfo clinic, Func<IServiceProvider, Task> work)
    {
        await using var scope = scopes.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Clinic, clinic);

        // Work on the whole clinic, by the system; nothing it reads is shown to a clinic's user.
        scope.ServiceProvider.GetRequiredService<BranchScope>().OpenAll();
        await work(scope.ServiceProvider);
    }

    private string ServerConnectionString(string database) =>
        new NpgsqlConnectionStringBuilder(configuration.GetConnectionString("Default")
            ?? throw new InvalidOperationException("Connection string 'Default' is not configured (ConnectionStrings:Default)."))
        { Database = database }.ConnectionString;
}

/// <summary>Adopting an existing installation's database at deploy time (docs/20 §6).</summary>
public sealed class AdoptOptions
{
    public const string Section = "Platform:Adopt";

    public string? Database { get; set; }

    public string? Code { get; set; }

    public string? Name { get; set; }
}

/// <summary>
/// Creates or migrates the platform database, seeds it, adopts a database when asked, and — when
/// migrating — migrates and seeds every clinic, one by one (docs/20 §5).
/// </summary>
public static class PlatformDatabase
{
    public static async Task InitializeAsync(IServiceProvider services, bool migrate, CancellationToken cancellationToken = default)
    {
        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        var db = provider.GetRequiredService<PlatformDbContext>();
        var logger = provider.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(PlatformDatabase));
        var time = provider.GetRequiredService<TimeProvider>();
        if (migrate)
        {
            var pending = (await db.Database.GetPendingMigrationsAsync(cancellationToken)).ToList();
            if (pending.Count > 0)
            {
                logger.LogInformation("Applying {Count} platform migration(s): {Migrations}", pending.Count, string.Join(", ", pending));
                await db.Database.MigrateAsync(cancellationToken);
            }
        }

        await SeedAsync(db, provider, logger, time, cancellationToken);
        await AdoptAsync(db, provider, logger, time, cancellationToken);
        if (!migrate)
        {
            return;
        }

        var provisioner = provider.GetRequiredService<IClinicProvisioner>();
        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstAsync(cancellationToken);
        var failures = new List<string>();
        foreach (var clinic in await db.Clinics.AsNoTracking().Include(s => s.Plan).OrderBy(s => s.Id).ToListAsync(cancellationToken))
        {
            try
            {
                await provisioner.AdoptAsync(ClinicService.ToTenant(clinic, clinic.Plan, settings), cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "Migrating the clinic {Code} ({Database}) failed", clinic.Code, clinic.DatabaseName);
                failures.Add(clinic.Code);
            }
        }

        if (failures.Count > 0)
        {
            throw new InvalidOperationException($"Migrating these clinics failed: {string.Join(", ", failures)}. The others are up to date.");
        }
    }

    private static async Task SeedAsync(PlatformDbContext db, IServiceProvider provider, ILogger logger, TimeProvider time, CancellationToken cancellationToken)
    {
        if (!await db.Settings.AnyAsync(cancellationToken))
        {
            db.Settings.Add(new PlatformSettings("PKR", 14, 7, null));
        }

        // Starting points the owner edits or stops offering; prices and limits are theirs to set.
        if (!await db.Plans.AnyAsync(cancellationToken))
        {
            db.Plans.Add(new Plan("Starter", 3000m, 1, 1, 3, "One doctor, and the front desk.", true, 1));
            db.Plans.Add(new Plan("Standard", 7500m, 2, 5, 15, "A clinic with a few doctors, and up to two branches.", true, 2));
            db.Plans.Add(new Plan("Pro", 15000m, null, null, null, "Any number of doctors, branches and staff.", true, 3));
        }

        await db.SaveChangesAsync(cancellationToken);

        var seed = provider.GetRequiredService<IOptions<PlatformOptions>>().Value.SeedAdmin;
        if (await db.PlatformUsers.AnyAsync(cancellationToken))
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(seed.Email) || string.IsNullOrWhiteSpace(seed.Password))
        {
            logger.LogWarning("No platform user exists yet. Set Platform:SeedAdmin:Email and Platform:SeedAdmin:Password for the first start.");
            return;
        }

        var hasher = provider.GetRequiredService<IPasswordHasher>();
        db.PlatformUsers.Add(new PlatformUser(seed.Email, string.IsNullOrWhiteSpace(seed.FullName) ? "Medzivo owner" : seed.FullName, hasher.Hash(seed.Password), mustChangePassword: true, time.GetUtcNow().UtcDateTime));
        await db.SaveChangesAsync(cancellationToken);
        logger.LogWarning("Created the first platform user {Email}. Sign in to the admin portal and change the password now.", PlatformUser.NormalizeEmail(seed.Email));
    }

    private static async Task AdoptAsync(PlatformDbContext db, IServiceProvider provider, ILogger logger, TimeProvider time, CancellationToken cancellationToken)
    {
        var adopt = provider.GetRequiredService<IOptions<AdoptOptions>>().Value;
        if (string.IsNullOrWhiteSpace(adopt.Database) || string.IsNullOrWhiteSpace(adopt.Code))
        {
            return;
        }

        var code = ClinicCode.Normalize(adopt.Code);
        if (ClinicCode.Problem(code) is { } problem)
        {
            throw new InvalidOperationException($"Platform:Adopt:Code '{code}': {problem}");
        }

        if (await db.Clinics.AnyAsync(s => s.Code == code || s.DatabaseName == adopt.Database, cancellationToken))
        {
            return;
        }

        var provisioner = provider.GetRequiredService<IClinicProvisioner>();
        if (!await provisioner.DatabaseExistsAsync(adopt.Database, cancellationToken))
        {
            throw new InvalidOperationException($"Platform:Adopt:Database '{adopt.Database}' does not exist.");
        }

        var settings = await db.Settings.OrderBy(s => s.Id).FirstAsync(cancellationToken);
        var plan = await db.Plans.OrderBy(p => p.SortOrder).FirstAsync(p => p.IsActive, cancellationToken);
        var now = time.GetUtcNow().UtcDateTime;
        var today = PlatformClock.Today(time);
        var clinic = new Clinic(code, string.IsNullOrWhiteSpace(adopt.Name) ? code : adopt.Name, adopt.Database, plan.Id, today.AddDays(settings.DefaultTrialDays - 1), null, null, null, "Adopted from an existing installation.", now, null);
        await provisioner.AdoptAsync(ClinicService.ToTenant(clinic, plan, settings), cancellationToken);
        db.Clinics.Add(clinic);
        await db.SaveChangesAsync(cancellationToken);
        db.PlatformAudit.Add(new PlatformAuditEntry(now, null, "system", PlatformAuditActions.ClinicAdopted, clinic.Id, clinic.Code, System.Text.Json.JsonSerializer.Serialize(new { database = adopt.Database }), null));
        await db.SaveChangesAsync(cancellationToken);
        logger.LogWarning("Adopted the database {Database} as the clinic {Code}", adopt.Database, code);
    }
}
