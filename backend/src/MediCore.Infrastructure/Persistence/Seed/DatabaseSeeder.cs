using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Settings;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Persistence.Seed;

public sealed class SeedOptions
{
    public const string Section = "Seed";

    public SuperAdminSeed SuperAdmin { get; set; } = new();

    /// <summary>Whether a new clinic starts with authenticators required of its administrators. Only automated tests turn it off.</summary>
    public bool RequireMfaForPrivileged { get; set; } = true;

    public sealed class SuperAdminSeed
    {
        public string Username { get; set; } = "admin";
        public string FullName { get; set; } = "Super Admin";
        public string? Email { get; set; }

        /// <summary>Required the first time the database is seeded; the user must change it on first login.</summary>
        public string? Password { get; set; }
    }
}

/// <summary>
/// Idempotent startup seed (docs/03 §7): permission catalog sync, the default roles, the
/// Super Admin, the default branch, document sequences and a default row for every settings
/// group. Existing rows are never overwritten — admins own them after the first run. MediCore Support
/// is not seeded: a clinic's support account is made by the first visit and switched off after (docs/27).
/// </summary>
public sealed class DatabaseSeeder(AppDbContext db, IPasswordHasher hasher, IOptions<SeedOptions> options, TimeProvider time, ILogger<DatabaseSeeder> logger)
{
    public static IReadOnlyDictionary<SequenceKind, (string Prefix, byte Padding)> DefaultSequences { get; } = new Dictionary<SequenceKind, (string, byte)>
    {
        [SequenceKind.Patient] = ("MR-", 6),
        [SequenceKind.Appointment] = ("APT-", 6),
        [SequenceKind.Encounter] = ("CON-", 6),
        [SequenceKind.Prescription] = ("RX-", 6),
        [SequenceKind.LabOrder] = ("LAB-", 6),
        [SequenceKind.Employee] = ("EMP-", 4),
    };

    public Task SeedAsync(CancellationToken cancellationToken = default) => SeedCoreAsync(null, cancellationToken);

    /// <summary>A new clinic's seed, whose Super Admin gets <paramref name="superAdminPassword"/> — a one-time password (docs/20 §6) — instead of Seed:SuperAdmin:Password.</summary>
    public Task SeedAsync(string superAdminPassword, CancellationToken cancellationToken) => SeedCoreAsync(superAdminPassword, cancellationToken);

    private async Task SeedCoreAsync(string? superAdminPassword, CancellationToken cancellationToken)
    {
        await SyncPermissionsAsync(cancellationToken);
        await SeedRolesAsync(cancellationToken);
        await SeedBranchAsync(cancellationToken);
        await SeedSuperAdminAsync(superAdminPassword, cancellationToken);
        await SeedSequencesAsync(cancellationToken);
        await SeedSettingsAsync(cancellationToken);
        await SeedClinicalAsync(cancellationToken);
    }

    /// <summary>The starting catalogues and one letter pad — only into empty tables.</summary>
    private async Task SeedClinicalAsync(CancellationToken cancellationToken)
    {
        await FillAsync(db.Diagnoses, ClinicalSeed.Diagnoses(), cancellationToken);
        await FillAsync(db.Medicines, ClinicalSeed.Medicines(), cancellationToken);
        await FillAsync(db.LabTests, ClinicalSeed.LabTests(), cancellationToken);
        await FillAsync(db.LetterPads, [ClinicalSeed.DefaultPad()], cancellationToken);
        await FillAsync(db.ClinicalTemplates, [ClinicalSeed.General()], cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
    }

    private static async Task FillAsync<T>(DbSet<T> table, IEnumerable<T> rows, CancellationToken cancellationToken)
        where T : class
    {
        if (!await table.IgnoreQueryFilters(QueryFilters.Deleted).AnyAsync(cancellationToken))
        {
            table.AddRange(rows);
        }
    }

    private async Task SyncPermissionsAsync(CancellationToken cancellationToken)
    {
        var existing = await db.Permissions.ToDictionaryAsync(p => p.Code, StringComparer.Ordinal, cancellationToken);
        var defined = Permissions.All.ToDictionary(p => p.Code, StringComparer.Ordinal);
        var added = 0;
        foreach (var definition in Permissions.All)
        {
            if (existing.TryGetValue(definition.Code, out var permission))
            {
                permission.Sync(definition.Module, definition.Description);
            }
            else
            {
                db.Permissions.Add(new Permission(definition.Code, definition.Module, definition.Description));
                added++;
            }
        }

        // Codes removed from the catalog disappear, with their grants (cascade).
        var obsolete = existing.Values.Where(p => !defined.ContainsKey(p.Code)).ToList();
        db.Permissions.RemoveRange(obsolete);
        await db.SaveChangesAsync(cancellationToken);
        if (added > 0 || obsolete.Count > 0)
        {
            logger.LogInformation("Permission catalog synced: {Added} added, {Removed} removed", added, obsolete.Count);
        }
    }

    private async Task SeedRolesAsync(CancellationToken cancellationToken)
    {
        // IgnoreQueryFilters: a default role an admin deleted must not come back on every restart.
        var existing = await db.Roles.IgnoreQueryFilters(QueryFilters.Deleted).Select(r => r.Name).ToListAsync(cancellationToken);
        var permissionIds = await db.Permissions.ToDictionaryAsync(p => p.Code, p => p.Id, StringComparer.Ordinal, cancellationToken);
        foreach (var definition in DefaultRoles.All.Where(d => !existing.Contains(d.Name, StringComparer.OrdinalIgnoreCase)))
        {
            var role = new Role(definition.Name, definition.Description, definition.IsSystem);
            role.GrantSeedPermissions(definition.Permissions.Select(code => permissionIds[code]));
            db.Roles.Add(role);
            logger.LogInformation("Seeded role {Role}", definition.Name);
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedBranchAsync(CancellationToken cancellationToken)
    {
        if (await db.Branches.IgnoreQueryFilters(QueryFilters.Deleted).AnyAsync(cancellationToken))
        {
            return;
        }

        db.Branches.Add(new Branch("MAIN", "Main branch", BranchType.Clinic, isDefault: true));
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedSuperAdminAsync(string? passwordOverride, CancellationToken cancellationToken)
    {
        var superAdminRole = await db.Roles.SingleAsync(r => r.IsSystem && r.Name == Role.SuperAdminName, cancellationToken);
        if (await db.Users.IgnoreQueryFilters(QueryFilters.Deleted).AnyAsync(u => u.RoleId == superAdminRole.Id && !u.IsSupport, cancellationToken))
        {
            return;
        }

        var seed = options.Value.SuperAdmin;
        var password = passwordOverride ?? seed.Password;
        if (string.IsNullOrWhiteSpace(password))
        {
            throw new InvalidOperationException(
                "No Super Admin exists yet. Set Seed:SuperAdmin:Password (environment variable Seed__SuperAdmin__Password) for the first start.");
        }

        var admin = new User(seed.Username, seed.FullName, seed.Email, hasher.Hash(password), superAdminRole.Id, employeeId: null, mustChangePassword: true);
        admin.SetAllBranches(true);
        db.Users.Add(admin);
        await db.SaveChangesAsync(cancellationToken);
        logger.LogWarning("Seeded Super Admin '{Username}'. Sign in and change the password now.", seed.Username);
    }

    private async Task SeedSequencesAsync(CancellationToken cancellationToken)
    {
        var existing = await db.DocumentSequences.Select(s => s.DocumentType).ToListAsync(cancellationToken);
        foreach (var (type, format) in DefaultSequences.Where(d => !existing.Contains(d.Key)))
        {
            db.DocumentSequences.Add(new DocumentSequence(type, format.Prefix, format.Padding));
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedSettingsAsync(CancellationToken cancellationToken)
    {
        // A group that no longer exists (Currency became part of Regional) leaves nothing behind.
        var defined = SettingsGroups.All.Values.Select(SettingsGroups.StorageKey).ToHashSet(StringComparer.Ordinal);
        var obsolete = await db.Settings.Where(s => !defined.Contains(s.Key)).ToListAsync(cancellationToken);
        db.Settings.RemoveRange(obsolete);

        var existing = await db.Settings.Select(s => s.Key).ToListAsync(cancellationToken);
        foreach (var type in SettingsGroups.All.Values)
        {
            var key = SettingsGroups.StorageKey(type);
            if (!existing.Contains(key))
            {
                var defaults = type == typeof(SecuritySettings)
                    ? new SecuritySettings { RequireMfaForPrivileged = options.Value.RequireMfaForPrivileged }
                    : Activator.CreateInstance(type)!;
                db.Settings.Add(new Setting(key, JsonSerializer.Serialize(defaults, type, SettingsGroups.Json), time.GetUtcNow().UtcDateTime, null));
            }
        }

        await db.SaveChangesAsync(cancellationToken);
    }
}
