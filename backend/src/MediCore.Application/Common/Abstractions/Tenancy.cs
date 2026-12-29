using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace MediCore.Application.Common.Abstractions;

/// <summary>What the address of a request is (docs/20 §1).</summary>
public enum HostKind
{
    /// <summary>A clinic — or, with one clinic per installation, every address.</summary>
    Clinic,

    /// <summary>The admin portal, <c>admin.{domain}</c>.</summary>
    Platform,

    /// <summary>"Go to your clinic": <c>app.{domain}</c>.</summary>
    Finder,

    /// <summary>No clinic has this address.</summary>
    Unknown,

    /// <summary>The public website (docs/24): <c>{domain}</c> and <c>www.{domain}</c>.</summary>
    Public,
}

/// <summary>The clinic a request, or a job's scope, belongs to: what the platform database says of it.</summary>
public sealed record TenantInfo(
    int ClinicId,
    string Code,
    string Name,
    string DatabaseName,
    ClinicStatus Status,
    DateOnly? TrialEndsAt,
    DateOnly? PaidUntil,
    DateOnly? ReadOnlyFrom,
    ClinicLimits Limits,
    string? ClosedClinicContact)
{
    public bool IsOpen => Status is not (ClinicStatus.Suspended or ClinicStatus.Cancelled);
}

/// <summary>
/// The clinic of the current request (docs/20 §3). With one clinic per installation
/// (<see cref="IsMultiTenant"/> false) there is no clinic record and <see cref="Scope"/> is empty,
/// so nothing changes for a single installation.
/// </summary>
public interface ITenantContext
{
    bool IsMultiTenant { get; }

    HostKind Kind { get; }

    /// <summary>The clinic; null on the admin portal, the finder, an unknown address, and with one clinic per installation.</summary>
    TenantInfo? Clinic { get; }

    /// <summary>Prefix for everything kept in memory per clinic ("" with one clinic per installation).</summary>
    string Scope { get; }
}

/// <summary>Finds a clinic by its code in the platform database; answers are cached briefly (docs/20 §3).</summary>
public interface IClinicDirectory
{
    Task<TenantInfo?> FindAsync(string code, CancellationToken cancellationToken = default);

    /// <summary>Drops what is remembered of the clinic, after the portal changed it.</summary>
    void Forget(string code);
}

/// <summary>The platform database (docs/20 §5).</summary>
public interface IPlatformDbContext
{
    DbSet<Clinic> Clinics { get; }
    DbSet<Plan> Plans { get; }
    DbSet<ClinicPayment> ClinicPayments { get; }
    DbSet<PlatformUser> PlatformUsers { get; }
    DbSet<PlanChangeRequest> PlanChangeRequests { get; }
    DbSet<ReceivingAccount> ReceivingAccounts { get; }
    DbSet<PaymentClaim> PaymentClaims { get; }
    DbSet<SignUp> SignUps { get; }
    DbSet<PlatformRefreshToken> PlatformRefreshTokens { get; }
    DbSet<PlatformAuditEntry> PlatformAudit { get; }
    DbSet<SupportSession> SupportSessions { get; }
    DbSet<PlatformSettings> Settings { get; }
    DbSet<BackupDestination> BackupDestinations { get; }
    DbSet<BackupSettings> BackupSettings { get; }
    DbSet<BackupRun> BackupRuns { get; }
    DbSet<BackupItem> BackupItems { get; }
    DbSet<StorageConnector> StorageConnectors { get; }
    DbSet<StorageConnectorClinic> StorageConnectorClinics { get; }
    DbSet<EmailSettings> EmailSettings { get; }

    DatabaseFacade Database { get; }

    /// <summary>What this context holds; the backup job lets go of one run's rows before the next.</summary>
    Microsoft.EntityFrameworkCore.ChangeTracking.ChangeTracker ChangeTracker { get; }

    Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry<TEntity> Entry<TEntity>(TEntity entity)
        where TEntity : class;

    /// <summary>Saves; a stale row version becomes 409 CONCURRENCY_CONFLICT.</summary>
    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);
}

/// <summary>What a clinic uses, read from its own database.</summary>
public sealed record ClinicUsage(
    int Branches,
    int Doctors,
    int Users,
    int Patients,
    int ConsultationsLast30Days,
    DateTime? LastConsultationAt,
    decimal DatabaseSizeMb);

/// <summary>Creates, adopts and reads the clinics' databases (docs/20 §6).</summary>
public interface IClinicProvisioner
{
    Task<bool> DatabaseExistsAsync(string databaseName, CancellationToken cancellationToken = default);

    /// <summary>
    /// Creates and migrates the clinic's database, seeds it with <paramref name="businessName"/> and
    /// returns the Super Admin's one-time password. If anything fails, the database is dropped.
    /// </summary>
    Task<string> CreateAsync(TenantInfo clinic, string businessName, CancellationToken cancellationToken = default);

    /// <summary>Migrates and seeds an existing database, keeping its data and users.</summary>
    Task AdoptAsync(TenantInfo clinic, CancellationToken cancellationToken = default);

    /// <summary>Drops a database that <see cref="CreateAsync"/> made, when recording its clinic failed.</summary>
    Task DropAsync(string databaseName, CancellationToken cancellationToken = default);

    Task<ClinicUsage> ReadUsageAsync(TenantInfo clinic, CancellationToken cancellationToken = default);

    /// <summary>
    /// A way back in for the clinic's owner (docs/20 §8): its Super Admin — <c>admin</c>, else the
    /// first — gets a one-time password to replace at the next sign-in; the account is unlocked and
    /// active again, and every session it had ends. The clinic's own audit log records who asked.
    /// </summary>
    Task<SuperAdminReset> ResetSuperAdminPasswordAsync(TenantInfo clinic, string requestedBy, CancellationToken cancellationToken = default);

    /// <summary>
    /// A MediCore Support visit is over (docs/27): in the clinic's own database the temporary support
    /// account is switched off and its sign-ins revoked, and the clinic's audit log records the end.
    /// </summary>
    Task CloseSupportAccessAsync(TenantInfo clinic, SupportVisitEnd visit, CancellationToken cancellationToken = default);

    /// <summary>
    /// A file kept among a clinic's own private files, read for the admin portal (docs/28 §6): the
    /// portal belongs to no clinic, so it borrows the clinic's scope to find where that clinic keeps files.
    /// Null when the file is gone; anything larger than <paramref name="maxBytes"/> is refused.
    /// </summary>
    Task<byte[]?> ReadClinicFileAsync(TenantInfo clinic, string reference, int maxBytes, CancellationToken cancellationToken = default);
}

/// <summary>The Super Admin's username and the one-time password that now opens the account.</summary>
public sealed record SuperAdminReset(string Username, string OneTimePassword);

/// <summary>Plan limits in a clinic's own services (docs/20 §7).</summary>
public static class PlanLimits
{
    public const string Branches = "branches";
    public const string Doctors = "doctors";
    public const string Users = "users";

    /// <summary>Refuses a new <paramref name="limit"/> when the clinic already has <paramref name="current"/> active ones and its plan allows no more.</summary>
    public static void EnsureRoom(ITenantContext tenant, string limit, int current)
    {
        if (tenant.Clinic is not { } clinic)
        {
            return;
        }

        var allowed = limit switch
        {
            Branches => clinic.Limits.Branches,
            Doctors => clinic.Limits.Doctors,
            Users => clinic.Limits.Users,
            _ => throw new ArgumentOutOfRangeException(nameof(limit), limit, "Unknown plan limit."),
        };

        if (allowed is { } max && current >= max)
        {
            throw new ConflictException(
                ErrorCodes.PlanLimit,
                $"This clinic's plan allows {max} {(max == 1 ? limit.TrimEnd('s') : limit)}. Contact Medzivo to change the plan.",
                new Dictionary<string, object?> { ["limit"] = limit, ["allowed"] = max });
        }
    }
}
