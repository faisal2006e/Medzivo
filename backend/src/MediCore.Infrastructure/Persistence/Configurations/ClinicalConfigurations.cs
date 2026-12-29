using MediCore.Domain.Clinical;
using MediCore.Domain.Clinics;
using MediCore.Domain.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MediCore.Infrastructure.Persistence.Configurations;

internal static class Clinical
{
    public const string Live = "\"IsDeleted\" = false";

    /// <summary>What every record made at a branch about a patient has: both keys, and the index a patient's page reads.</summary>
    public static void AtBranch<T>(this EntityTypeBuilder<T> builder)
        where T : class, Domain.Common.IBranchScoped
    {
        builder.HasOne<Branch>().WithMany().HasForeignKey(e => e.BranchId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(e => e.PatientId);
    }
}

internal sealed class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> builder)
    {
        builder.ToTable("Patients");
        builder.Property(p => p.PhotoPath).HasColumnType("text");
        builder.Property(p => p.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(p => p.Code).IsUnique().HasFilter(Clinical.Live).HasDatabaseName("UX_Patients_Code");
        builder.HasIndex(p => p.FullName);
        builder.HasIndex(p => p.Phone);
        builder.HasIndex(p => p.NationalId);
        builder.HasOne<Branch>().WithMany().HasForeignKey(p => p.BranchId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class HistoryEntryConfiguration : IEntityTypeConfiguration<HistoryEntry>
{
    public void Configure(EntityTypeBuilder<HistoryEntry> builder) =>
        builder.ToTable("HistoryEntries").HasOne<Patient>().WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
}

internal sealed class AllergyConfiguration : IEntityTypeConfiguration<Allergy>
{
    public void Configure(EntityTypeBuilder<Allergy> builder) =>
        builder.ToTable("Allergies").HasOne<Patient>().WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
}

internal sealed class PatientConditionConfiguration : IEntityTypeConfiguration<PatientCondition>
{
    public void Configure(EntityTypeBuilder<PatientCondition> builder)
    {
        builder.ToTable("PatientConditions").HasOne<Patient>().WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Diagnosis>().WithMany().HasForeignKey(e => e.DiagnosisId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PatientConsentConfiguration : IEntityTypeConfiguration<PatientConsent>
{
    public void Configure(EntityTypeBuilder<PatientConsent> builder) =>
        builder.ToTable("PatientConsents").HasOne<Patient>().WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
}

internal sealed class PortalAccountConfiguration : IEntityTypeConfiguration<PortalAccount>
{
    public void Configure(EntityTypeBuilder<PortalAccount> builder)
    {
        builder.ToTable("PortalAccounts");
        builder.Property(a => a.PasswordHash).HasColumnType("text");
        builder.HasIndex(a => a.PatientId).IsUnique().HasDatabaseName("UX_PortalAccounts_PatientId");
        builder.HasIndex(a => a.Login).IsUnique().HasDatabaseName("UX_PortalAccounts_Login");
        builder.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PortalSessionConfiguration : IEntityTypeConfiguration<PortalSession>
{
    public void Configure(EntityTypeBuilder<PortalSession> builder)
    {
        builder.ToTable("PortalSessions");
        builder.Property(s => s.TokenHash).HasColumnType("text");
        builder.HasIndex(s => s.TokenHash).IsUnique();
        builder.HasOne(s => s.Account).WithMany().HasForeignKey(s => s.AccountId).OnDelete(DeleteBehavior.Cascade);
    }
}

internal sealed class DoctorConfiguration : IEntityTypeConfiguration<Doctor>
{
    public void Configure(EntityTypeBuilder<Doctor> builder)
    {
        builder.ToTable("Doctors");
        builder.Property(d => d.SignaturePath).HasColumnType("text");
        builder.HasIndex(d => d.UserId).IsUnique().HasFilter("\"UserId\" IS NOT NULL AND \"IsDeleted\" = false").HasDatabaseName("UX_Doctors_UserId");
        builder.HasOne(d => d.User).WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<LetterPad>().WithMany().HasForeignKey(d => d.LetterPadId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class LetterPadConfiguration : IEntityTypeConfiguration<LetterPad>
{
    public void Configure(EntityTypeBuilder<LetterPad> builder)
    {
        builder.ToTable("LetterPads");
        builder.Property(p => p.WidthMm).HasPrecision(6, 1);
        builder.Property(p => p.HeightMm).HasPrecision(6, 1);
        builder.Property(p => p.Body).HasColumnType("text");
        builder.Property(p => p.Elements).HasColumnType("text");
        builder.Property(p => p.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(p => p.Name).IsUnique().HasFilter(Clinical.Live).HasDatabaseName("UX_LetterPads_Name");
        builder.HasIndex(p => p.IsDefault).IsUnique().HasFilter("\"IsDefault\" = true AND \"IsDeleted\" = false").HasDatabaseName("UX_LetterPads_IsDefault");
    }
}

internal sealed class DiagnosisConfiguration : IEntityTypeConfiguration<Diagnosis>
{
    public void Configure(EntityTypeBuilder<Diagnosis> builder)
    {
        builder.ToTable("Diagnoses");
        builder.HasIndex(d => d.Code).IsUnique().HasFilter(Clinical.Live).HasDatabaseName("UX_Diagnoses_Code");
    }
}

internal sealed class MedicineConfiguration : IEntityTypeConfiguration<Medicine>
{
    public void Configure(EntityTypeBuilder<Medicine> builder)
    {
        builder.ToTable("Medicines");
        builder.HasIndex(m => new { m.Name, m.Strength, m.Form }).IsUnique().AreNullsDistinct(false).HasFilter(Clinical.Live).HasDatabaseName("UX_Medicines_Name");
    }
}

internal sealed class LabTestConfiguration : IEntityTypeConfiguration<LabTest>
{
    public void Configure(EntityTypeBuilder<LabTest> builder)
    {
        builder.ToTable("LabTests");
        builder.HasIndex(t => t.Code).IsUnique().HasFilter(Clinical.Live).HasDatabaseName("UX_LabTests_Code");
    }
}

internal sealed class ClinicalTemplateConfiguration : IEntityTypeConfiguration<ClinicalTemplate>
{
    public void Configure(EntityTypeBuilder<ClinicalTemplate> builder)
    {
        builder.ToTable("ClinicalTemplates");
        builder.Property(t => t.Fields).HasColumnType("text");
        builder.HasIndex(t => t.Name).IsUnique().HasFilter(Clinical.Live).HasDatabaseName("UX_ClinicalTemplates_Name");
    }
}

internal sealed class PrescriptionTemplateConfiguration : IEntityTypeConfiguration<PrescriptionTemplate>
{
    public void Configure(EntityTypeBuilder<PrescriptionTemplate> builder)
    {
        builder.ToTable("PrescriptionTemplates");
        builder.Property(t => t.Items).HasColumnType("text");
        builder.HasOne<Doctor>().WithMany().HasForeignKey(t => t.DoctorId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class AppointmentConfiguration : IEntityTypeConfiguration<Appointment>
{
    public void Configure(EntityTypeBuilder<Appointment> builder)
    {
        builder.ToTable("Appointments");
        builder.AtBranch();
        builder.Ignore(a => a.IsOpen);
        builder.HasIndex(a => a.Number).IsUnique();
        builder.HasIndex(a => new { a.DoctorId, a.StartsAt });
        builder.HasIndex(a => a.StartsAt);
        builder.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(a => a.Doctor).WithMany().HasForeignKey(a => a.DoctorId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class EncounterConfiguration : IEntityTypeConfiguration<Encounter>
{
    public void Configure(EntityTypeBuilder<Encounter> builder)
    {
        builder.ToTable("Encounters");
        builder.AtBranch();
        foreach (var name in new[]
        {
            nameof(Encounter.ChiefComplaint), nameof(Encounter.Symptoms), nameof(Encounter.HistoryOfPresentIllness), nameof(Encounter.PastHistory),
            nameof(Encounter.Examination), nameof(Encounter.Findings), nameof(Encounter.Assessment), nameof(Encounter.TreatmentPlan), nameof(Encounter.Advice),
            nameof(Encounter.DoctorNotes), nameof(Encounter.TemplateValues), nameof(Encounter.SignatureHash),
        })
        {
            // text, not citext: a correction of one letter's case is still a correction.
            builder.Property(name).HasColumnType("text");
        }

        builder.Property(e => e.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(e => e.Number).IsUnique();
        builder.HasIndex(e => e.VisitDate);
        builder.HasIndex(e => new { e.DoctorId, e.Status });
        builder.HasIndex(e => e.AppointmentId).IsUnique().HasFilter("\"AppointmentId\" IS NOT NULL AND \"Status\" <> 6").HasDatabaseName("UX_Encounters_AppointmentId");
        builder.HasOne(e => e.Patient).WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.Doctor).WithMany().HasForeignKey(e => e.DoctorId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Appointment>().WithMany().HasForeignKey(e => e.AppointmentId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<ClinicalTemplate>().WithMany().HasForeignKey(e => e.TemplateId).OnDelete(DeleteBehavior.Restrict);
        builder.HasMany(e => e.Diagnoses).WithOne().HasForeignKey(d => d.EncounterId).OnDelete(DeleteBehavior.Cascade);
        builder.HasMany(e => e.Amendments).WithOne().HasForeignKey(a => a.EncounterId).OnDelete(DeleteBehavior.Restrict);
        builder.Navigation(e => e.Diagnoses).UsePropertyAccessMode(PropertyAccessMode.Field);
        builder.Navigation(e => e.Amendments).UsePropertyAccessMode(PropertyAccessMode.Field);
        builder.Ignore(e => e.IsSigned);
        builder.Ignore(e => e.IsEditable);
    }
}

internal sealed class EncounterDiagnosisConfiguration : IEntityTypeConfiguration<EncounterDiagnosis>
{
    public void Configure(EntityTypeBuilder<EncounterDiagnosis> builder)
    {
        builder.ToTable("EncounterDiagnoses");
        builder.Property(d => d.Name).HasColumnType("text");
        builder.Property(d => d.Code).HasColumnType("text");
        builder.Property(d => d.Notes).HasColumnType("text");
        builder.HasOne<Diagnosis>().WithMany().HasForeignKey(d => d.DiagnosisId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class EncounterAmendmentConfiguration : IEntityTypeConfiguration<EncounterAmendment>
{
    public void Configure(EntityTypeBuilder<EncounterAmendment> builder)
    {
        builder.ToTable("EncounterAmendments");
        builder.Property(a => a.Before).HasColumnType("text");
        builder.Property(a => a.After).HasColumnType("text");
        builder.HasOne<User>().WithMany().HasForeignKey(a => a.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class VitalSetConfiguration : IEntityTypeConfiguration<VitalSet>
{
    public void Configure(EntityTypeBuilder<VitalSet> builder)
    {
        builder.ToTable("VitalSets");
        builder.AtBranch();
        builder.HasOne(v => v.Patient).WithMany().HasForeignKey(v => v.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(v => v.EncounterId).OnDelete(DeleteBehavior.Restrict);
        foreach (var name in new[] { nameof(VitalSet.TemperatureC), nameof(VitalSet.WeightKg), nameof(VitalSet.HeightCm), nameof(VitalSet.Bmi), nameof(VitalSet.GlucoseMgDl) })
        {
            builder.Property(name).HasPrecision(6, 1);
        }
    }
}

internal sealed class FollowUpConfiguration : IEntityTypeConfiguration<FollowUp>
{
    public void Configure(EntityTypeBuilder<FollowUp> builder)
    {
        builder.ToTable("FollowUps");
        builder.AtBranch();
        builder.HasIndex(f => new { f.Status, f.DueOn });
        builder.HasOne(f => f.Patient).WithMany().HasForeignKey(f => f.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(f => f.Doctor).WithMany().HasForeignKey(f => f.DoctorId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(f => f.EncounterId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Appointment>().WithMany().HasForeignKey(f => f.AppointmentId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PrescriptionConfiguration : IEntityTypeConfiguration<Prescription>
{
    public void Configure(EntityTypeBuilder<Prescription> builder)
    {
        builder.ToTable("Prescriptions");
        builder.AtBranch();
        builder.Property(p => p.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(p => p.Number).IsUnique();
        builder.HasIndex(p => p.IssuedOn);
        builder.HasOne(p => p.Patient).WithMany().HasForeignKey(p => p.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(p => p.Doctor).WithMany().HasForeignKey(p => p.DoctorId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(p => p.EncounterId).OnDelete(DeleteBehavior.Restrict);
        builder.HasMany(p => p.Items).WithOne().HasForeignKey(i => i.PrescriptionId).OnDelete(DeleteBehavior.Cascade);
        builder.Navigation(p => p.Items).UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class PrescriptionItemConfiguration : IEntityTypeConfiguration<PrescriptionItem>
{
    public void Configure(EntityTypeBuilder<PrescriptionItem> builder)
    {
        builder.ToTable("PrescriptionItems");
        builder.HasOne<Medicine>().WithMany().HasForeignKey(i => i.MedicineId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class LabOrderConfiguration : IEntityTypeConfiguration<LabOrder>
{
    public void Configure(EntityTypeBuilder<LabOrder> builder)
    {
        builder.ToTable("LabOrders");
        builder.AtBranch();
        builder.Property(o => o.RowVersion).IsConcurrencyToken().HasColumnType("bytea");
        builder.HasIndex(o => o.Number).IsUnique();
        builder.HasIndex(o => new { o.Status, o.RequestedAt });
        builder.HasOne(o => o.Patient).WithMany().HasForeignKey(o => o.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(o => o.Doctor).WithMany().HasForeignKey(o => o.DoctorId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(o => o.EncounterId).OnDelete(DeleteBehavior.Restrict);
        builder.HasMany(o => o.Items).WithOne().HasForeignKey(i => i.LabOrderId).OnDelete(DeleteBehavior.Cascade);
        builder.Navigation(o => o.Items).UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class LabOrderItemConfiguration : IEntityTypeConfiguration<LabOrderItem>
{
    public void Configure(EntityTypeBuilder<LabOrderItem> builder)
    {
        builder.ToTable("LabOrderItems");
        builder.HasOne<LabTest>().WithMany().HasForeignKey(i => i.LabTestId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class ClinicalDocumentConfiguration : IEntityTypeConfiguration<ClinicalDocument>
{
    public void Configure(EntityTypeBuilder<ClinicalDocument> builder)
    {
        builder.ToTable("ClinicalDocuments");
        builder.AtBranch();
        builder.Property(d => d.FileReference).HasColumnType("text");
        builder.HasOne(d => d.Patient).WithMany().HasForeignKey(d => d.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(d => d.EncounterId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<LabOrder>().WithMany().HasForeignKey(d => d.LabOrderId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class RecordAccessConfiguration : IEntityTypeConfiguration<RecordAccess>
{
    public void Configure(EntityTypeBuilder<RecordAccess> builder)
    {
        builder.ToTable("RecordAccesses");
        builder.HasIndex(a => a.At);
        builder.HasIndex(a => new { a.PatientId, a.At });
        builder.HasIndex(a => new { a.UserId, a.At });
        builder.HasOne(a => a.Patient).WithMany().HasForeignKey(a => a.PatientId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class EmergencyAccessConfiguration : IEntityTypeConfiguration<EmergencyAccess>
{
    public void Configure(EntityTypeBuilder<EmergencyAccess> builder)
    {
        builder.ToTable("EmergencyAccesses");
        builder.HasIndex(e => new { e.UserId, e.ExpiresAt });
        builder.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Patient>().WithMany().HasForeignKey(e => e.PatientId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class UserBranchConfiguration : IEntityTypeConfiguration<UserBranch>
{
    public void Configure(EntityTypeBuilder<UserBranch> builder)
    {
        builder.ToTable("UserBranches");
        builder.HasIndex(b => new { b.UserId, b.BranchId }).IsUnique();
        builder.HasOne<User>().WithMany().HasForeignKey(b => b.UserId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Branch>().WithMany().HasForeignKey(b => b.BranchId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class ClinicalLetterConfiguration : IEntityTypeConfiguration<ClinicalLetter>
{
    public void Configure(EntityTypeBuilder<ClinicalLetter> builder)
    {
        builder.ToTable("ClinicalLetters");
        builder.AtBranch();
        builder.Property(l => l.Body).HasColumnType("text");
        builder.HasOne(l => l.Patient).WithMany().HasForeignKey(l => l.PatientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(l => l.Doctor).WithMany().HasForeignKey(l => l.DoctorId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Encounter>().WithMany().HasForeignKey(l => l.EncounterId).OnDelete(DeleteBehavior.Restrict);
    }
}
