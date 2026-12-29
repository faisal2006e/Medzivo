using System.Reflection;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Audit;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Email;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.People;
using MediCore.Domain.Reports;
using MediCore.Domain.Settings;
using MediCore.Infrastructure.Persistence.SaveChanges;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Npgsql;

namespace MediCore.Infrastructure.Persistence;

public sealed class AppDbContext(DbContextOptions<AppDbContext> options, ICurrentUser currentUser, TimeProvider time, BranchScope scope)
    : DbContext(options), IAppDbContext
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<Permission> Permissions => Set<Permission>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<Employee> Employees => Set<Employee>();
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<DocumentSequence> DocumentSequences => Set<DocumentSequence>();
    public DbSet<UserPreference> UserPreferences => Set<UserPreference>();
    public DbSet<CustomReport> CustomReports => Set<CustomReport>();
    public DbSet<ClinicMailbox> ClinicMailboxes => Set<ClinicMailbox>();
    public DbSet<ReportSchedule> ReportSchedules => Set<ReportSchedule>();
    public DbSet<ReportDelivery> ReportDeliveries => Set<ReportDelivery>();
    public DbSet<EmailTemplate> EmailTemplates => Set<EmailTemplate>();
    public DbSet<FileStore> FileStores => Set<FileStore>();

    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<HistoryEntry> HistoryEntries => Set<HistoryEntry>();
    public DbSet<Allergy> Allergies => Set<Allergy>();
    public DbSet<PatientCondition> PatientConditions => Set<PatientCondition>();
    public DbSet<PatientConsent> PatientConsents => Set<PatientConsent>();
    public DbSet<PortalAccount> PortalAccounts => Set<PortalAccount>();
    public DbSet<PortalSession> PortalSessions => Set<PortalSession>();
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public DbSet<LetterPad> LetterPads => Set<LetterPad>();
    public DbSet<Diagnosis> Diagnoses => Set<Diagnosis>();
    public DbSet<Medicine> Medicines => Set<Medicine>();
    public DbSet<LabTest> LabTests => Set<LabTest>();
    public DbSet<ClinicalTemplate> ClinicalTemplates => Set<ClinicalTemplate>();
    public DbSet<PrescriptionTemplate> PrescriptionTemplates => Set<PrescriptionTemplate>();
    public DbSet<Appointment> Appointments => Set<Appointment>();
    public DbSet<Encounter> Encounters => Set<Encounter>();
    public DbSet<EncounterDiagnosis> EncounterDiagnoses => Set<EncounterDiagnosis>();
    public DbSet<EncounterAmendment> EncounterAmendments => Set<EncounterAmendment>();
    public DbSet<VitalSet> VitalSets => Set<VitalSet>();
    public DbSet<FollowUp> FollowUps => Set<FollowUp>();
    public DbSet<Prescription> Prescriptions => Set<Prescription>();
    public DbSet<PrescriptionItem> PrescriptionItems => Set<PrescriptionItem>();
    public DbSet<LabOrder> LabOrders => Set<LabOrder>();
    public DbSet<LabOrderItem> LabOrderItems => Set<LabOrderItem>();
    public DbSet<ClinicalDocument> ClinicalDocuments => Set<ClinicalDocument>();
    public DbSet<ClinicalLetter> ClinicalLetters => Set<ClinicalLetter>();
    public DbSet<RecordAccess> RecordAccesses => Set<RecordAccess>();
    public DbSet<EmergencyAccess> EmergencyAccesses => Set<EmergencyAccess>();
    public DbSet<UserBranch> UserBranches => Set<UserBranch>();

    /// <summary>
    /// The save pipeline: stamp A-columns, turn deletes of S-entities into soft deletes, capture
    /// the audit trail, save — all in one transaction, so a change can never commit without its
    /// audit rows (BR-10). Database errors that callers can act on become domain conflicts.
    /// </summary>
    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        ChangeTracker.DetectChanges();
        var now = time.GetUtcNow().UtcDateTime;
        AuditableStamper.Apply(ChangeTracker, currentUser.UserId, now);
        SoftDeleter.Apply(ChangeTracker, currentUser.UserId, now);
        RowVersionStamper.Apply(ChangeTracker);
        var trail = AuditTrail.Capture(ChangeTracker);

        try
        {
            if (trail.IsEmpty)
            {
                return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
            }

            if (!trail.NeedsGeneratedKeys)
            {
                AuditLogs.AddRange(trail.Build(currentUser, now));
                return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
            }

            // Inserted rows get their keys from the database: save them first, then write the audit
            // rows that reference those keys — inside one transaction.
            var ownTransaction = Database.CurrentTransaction is null ? await Database.BeginTransactionAsync(cancellationToken) : null;
            try
            {
                var result = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
                AuditLogs.AddRange(trail.Build(currentUser, now));
                await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
                if (ownTransaction is not null)
                {
                    await ownTransaction.CommitAsync(cancellationToken);
                }

                return result;
            }
            finally
            {
                if (ownTransaction is not null)
                {
                    await ownTransaction.DisposeAsync();
                }
            }
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new ConflictException(
                ErrorCodes.ConcurrencyConflict,
                "This record was changed by someone else after you opened it. Reload it and try again.",
                new Dictionary<string, object?> { ["entity"] = ex.Entries.Count > 0 ? ex.Entries[0].Metadata.ClrType.Name : null });
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } sql)
        {
            throw UniqueViolation(sql.ConstraintName);
        }
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess) =>
        throw new NotSupportedException("Use SaveChangesAsync: the save pipeline is asynchronous.");

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<decimal>().HavePrecision(18, 4);
        configurationBuilder.Properties<DateTime>().HaveColumnType("timestamp(3) with time zone").HaveConversion<UtcConverter>();
        configurationBuilder.Properties<DateTime?>().HaveColumnType("timestamp(3) with time zone").HaveConversion<NullableUtcConverter>();
        // citext: names, codes and searches match whatever their case, as people expect. Lengths are the validators'.
        configurationBuilder.Properties<string>().HaveColumnType("citext");
    }

    /// <summary>The names of the global filters: a query that must see deleted rows drops that one and keeps the other.</summary>
    public const string SoftDeleteFilter = QueryFilters.SoftDelete;
    public const string BranchFilter = QueryFilters.Branch;

    // Read when a query runs, not when the model is built: each scope's own branches (docs/03 §2).
    private bool ScopeAll => scope.AllBranches;
    private IReadOnlyList<int> ScopeBranches => scope.BranchIds;
    private IReadOnlyList<int> ScopePatients => scope.PatientIds;

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasPostgresExtension("citext");
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(AppDbContext).Assembly);
        foreach (var type in modelBuilder.Model.GetEntityTypes().Select(t => t.ClrType).ToList())
        {
            if (typeof(ISoftDelete).IsAssignableFrom(type))
            {
                Invoke(nameof(FilterDeleted), type, modelBuilder);
            }

            if (typeof(IBranchScoped).IsAssignableFrom(type))
            {
                Invoke(nameof(FilterBranch), type, modelBuilder);
            }
        }
    }

    private void Invoke(string method, Type entity, ModelBuilder modelBuilder) =>
        typeof(AppDbContext).GetMethod(method, BindingFlags.Instance | BindingFlags.Static | BindingFlags.NonPublic)!.MakeGenericMethod(entity).Invoke(this, [modelBuilder]);

    private static void FilterDeleted<T>(ModelBuilder modelBuilder)
        where T : class, ISoftDelete =>
        modelBuilder.Entity<T>().HasQueryFilter(SoftDeleteFilter, e => !e.IsDeleted);

    private void FilterBranch<T>(ModelBuilder modelBuilder)
        where T : class, IBranchScoped =>
        modelBuilder.Entity<T>().HasQueryFilter(BranchFilter, e => ScopeAll || ScopeBranches.Contains(e.BranchId) || ScopePatients.Contains(e.PatientId));

    /// <summary>Known unique indexes → the field and the message a form should show.</summary>
    private static readonly Dictionary<string, (string Field, string Message)> UniqueIndexes = new(StringComparer.OrdinalIgnoreCase)
    {
        ["UX_Users_Username"] = ("username", "This username is already taken."),
        ["UX_Users_Email"] = ("email", "Another user already uses this email address."),
        ["UX_Users_EmployeeId"] = ("employeeId", "This employee is already linked to another user."),
        ["UX_Roles_Name"] = ("name", "A role with this name already exists."),
        ["UX_Employees_Code"] = ("code", "This employee code is already in use."),
        ["UX_Branches_Code"] = ("code", "This branch code is already in use."),
        ["UX_Patients_Code"] = ("code", "This record number is already in use."),
        ["UX_Doctors_UserId"] = ("userId", "This user is already linked to another doctor."),
        ["UX_LetterPads_Name"] = ("name", "A letter pad with this name already exists."),
        ["UX_Diagnoses_Code"] = ("code", "This diagnosis code is already in the catalogue."),
        ["UX_LabTests_Code"] = ("code", "This test code is already in use."),
        ["UX_Medicines_Name"] = ("name", "This medicine, strength and form is already in the catalogue."),
        ["UX_ClinicalTemplates_Name"] = ("name", "A template with this name already exists."),
        ["UX_PortalAccounts_Login"] = ("login", "Another patient already signs in with this name."),
        ["UX_Encounters_AppointmentId"] = ("appointmentId", "This appointment already has a consultation."),
        ["UX_CustomReports_Name"] = ("name", "A report with this name already exists."),
        ["UX_EmailTemplates_Name"] = ("name", "An email with this name already exists."),
    };

    private static ConflictException UniqueViolation(string? index)
    {
        if (index is not null && UniqueIndexes.TryGetValue(index, out var known))
        {
            return ConflictException.Duplicate(known.Field, known.Message);
        }

        return new ConflictException(ErrorCodes.Duplicate, "A record with the same value already exists.", new Dictionary<string, object?> { ["index"] = index });
    }

    private sealed class UtcConverter() : ValueConverter<DateTime, DateTime>(
        v => v.Kind == DateTimeKind.Utc ? v : v.ToUniversalTime(),
        v => DateTime.SpecifyKind(v, DateTimeKind.Utc));

    private sealed class NullableUtcConverter() : ValueConverter<DateTime?, DateTime?>(
        v => v == null ? v : v.Value.Kind == DateTimeKind.Utc ? v : v.Value.ToUniversalTime(),
        v => v == null ? v : DateTime.SpecifyKind(v.Value, DateTimeKind.Utc));
}
