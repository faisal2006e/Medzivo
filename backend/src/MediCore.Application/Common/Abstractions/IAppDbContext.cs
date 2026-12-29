using MediCore.Domain.Audit;
using MediCore.Domain.Clinical;
using MediCore.Domain.Email;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.People;
using MediCore.Domain.Reports;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace MediCore.Application.Common.Abstractions;

/// <summary>
/// The unit of work the Application layer works against. DbContext already is a repository +
/// unit of work, so there are no per-entity repositories; the posting ports are the exception.
/// </summary>
public interface IAppDbContext
{
    DbSet<User> Users { get; }
    DbSet<Role> Roles { get; }
    DbSet<Permission> Permissions { get; }
    DbSet<RolePermission> RolePermissions { get; }
    DbSet<RefreshToken> RefreshTokens { get; }
    DbSet<Employee> Employees { get; }
    DbSet<Branch> Branches { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<Setting> Settings { get; }
    DbSet<DocumentSequence> DocumentSequences { get; }
    DbSet<UserPreference> UserPreferences { get; }

    DbSet<Patient> Patients { get; }
    DbSet<HistoryEntry> HistoryEntries { get; }
    DbSet<Allergy> Allergies { get; }
    DbSet<PatientCondition> PatientConditions { get; }
    DbSet<PatientConsent> PatientConsents { get; }
    DbSet<PortalAccount> PortalAccounts { get; }
    DbSet<PortalSession> PortalSessions { get; }
    DbSet<Doctor> Doctors { get; }
    DbSet<LetterPad> LetterPads { get; }
    DbSet<Diagnosis> Diagnoses { get; }
    DbSet<Medicine> Medicines { get; }
    DbSet<LabTest> LabTests { get; }
    DbSet<ClinicalTemplate> ClinicalTemplates { get; }
    DbSet<PrescriptionTemplate> PrescriptionTemplates { get; }
    DbSet<Appointment> Appointments { get; }
    DbSet<Encounter> Encounters { get; }
    DbSet<EncounterDiagnosis> EncounterDiagnoses { get; }
    DbSet<EncounterAmendment> EncounterAmendments { get; }
    DbSet<VitalSet> VitalSets { get; }
    DbSet<FollowUp> FollowUps { get; }
    DbSet<Prescription> Prescriptions { get; }
    DbSet<PrescriptionItem> PrescriptionItems { get; }
    DbSet<LabOrder> LabOrders { get; }
    DbSet<LabOrderItem> LabOrderItems { get; }
    DbSet<ClinicalDocument> ClinicalDocuments { get; }
    DbSet<ClinicalLetter> ClinicalLetters { get; }
    DbSet<RecordAccess> RecordAccesses { get; }
    DbSet<EmergencyAccess> EmergencyAccesses { get; }
    DbSet<UserBranch> UserBranches { get; }

    /// <summary>The clinic's own reports (docs/32).</summary>
    DbSet<CustomReport> CustomReports { get; }

    /// <summary>The mailbox the clinic sends its own post from, and the reports it sends (docs/32 §6).</summary>
    DbSet<ClinicMailbox> ClinicMailboxes { get; }

    DbSet<ReportSchedule> ReportSchedules { get; }

    DbSet<ReportDelivery> ReportDeliveries { get; }

    /// <summary>The emails a clinic designed (docs/33).</summary>
    DbSet<EmailTemplate> EmailTemplates { get; }

    DbSet<FileStore> FileStores { get; }

    DatabaseFacade Database { get; }

    EntityEntry<TEntity> Entry<TEntity>(TEntity entity)
        where TEntity : class;

    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);
}
