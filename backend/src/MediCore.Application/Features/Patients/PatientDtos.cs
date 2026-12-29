using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Domain.Clinical;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Patients;

public sealed record SavePatientRequest(
    string FullName,
    DateOnly? DateOfBirth,
    Gender Gender,
    string? BloodGroup,
    string? Phone,
    string? Email,
    string? NationalId,
    string? Address,
    string? City,
    string? EmergencyContactName,
    string? EmergencyContactPhone,
    string? EmergencyContactRelation,
    int? BranchId,
    string? Notes,
    bool AllowEmail,
    bool AllowSms,
    string? RowVersion = null,
    // Set once somebody has looked at the likely duplicates and says this is a different person.
    bool ConfirmedNew = false)
{
    public PatientDetails ToDetails() => new(
        FullName, DateOfBirth, Gender, BloodGroup, Phone, Email, NationalId, Address, City,
        EmergencyContactName, EmergencyContactPhone, EmergencyContactRelation, BranchId, Notes);
}

public sealed record PatientDto(
    int Id,
    string Code,
    string FullName,
    DateOnly? DateOfBirth,
    Gender Gender,
    string? BloodGroup,
    string? Phone,
    string? Email,
    string? NationalId,
    string? Address,
    string? City,
    string? EmergencyContactName,
    string? EmergencyContactPhone,
    string? EmergencyContactRelation,
    int? BranchId,
    string? BranchName,
    string? Notes,
    bool AllowEmail,
    bool AllowSms,
    bool IsActive,
    DateTime CreatedAt,
    string RowVersion)
{
    public string? PhotoUrl { get; init; }

    /// <summary>Until when the caller has this patient open under emergency access.</summary>
    public DateTime? EmergencyUntil { get; init; }
}

public sealed record HistoryEntryDto(int Id, HistoryKind Kind, string Title, string? Details, string? Relation, DateOnly? OccurredOn, bool IsCurrent, DateTime CreatedAt);

public sealed record SaveHistoryEntryRequest(HistoryKind Kind, string Title, string? Details, string? Relation, DateOnly? OccurredOn, bool IsCurrent);

public sealed record AllergyDto(int Id, string Substance, AllergyCategory Category, AllergySeverity Severity, string? Reaction, DateOnly? NotedOn, bool IsActive);

public sealed record SaveAllergyRequest(string Substance, AllergyCategory Category, AllergySeverity Severity, string? Reaction, DateOnly? NotedOn, bool IsActive);

public sealed record ConditionDto(int Id, int? DiagnosisId, string? Code, string Name, DateOnly? OnsetOn, DateOnly? ResolvedOn, string? Notes);

public sealed record SaveConditionRequest(int? DiagnosisId, string Name, DateOnly? OnsetOn, DateOnly? ResolvedOn, string? Notes);

/// <summary>The clinical background of a patient, as the profile and the consultation show it.</summary>
public sealed record PatientBackgroundDto(
    IReadOnlyList<AllergyDto> Allergies,
    IReadOnlyList<ConditionDto> Conditions,
    IReadOnlyList<HistoryEntryDto> History,
    IReadOnlyList<CurrentMedicineDto> Medicines);

public sealed record CurrentMedicineDto(string Name, string? Dose, string? Frequency, string? Duration, DateOnly IssuedOn, string DoctorName);

public sealed record ConsentDto(int Id, ConsentType Type, string GivenBy, string? Notes, DateTime GivenAt, DateTime? WithdrawnAt, string? WithdrawnReason);

public sealed record GiveConsentRequest(ConsentType Type, string GivenBy, string? Notes);

public sealed record ReasonRequest(string Reason);

public sealed record TimelineItemDto(string Kind, int Id, DateTime At, string Title, string? Detail, string? Status, string? DoctorName, string? BranchName);

public sealed record PortalAccessDto(bool HasAccount, bool IsActive, string? Login, DateTime? LastLoginAt, bool HasConsent);

/// <summary>Shown once, to be handed to the patient: only its hash is kept.</summary>
public sealed record PortalPasswordDto(string Login, string OneTimePassword);

public sealed record PortalLoginRequest(string Login);

public sealed class PatientListRow
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public Gender Gender { get; set; }
    public DateOnly? DateOfBirth { get; set; }
    public string? BloodGroup { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? NationalId { get; set; }
    public string? City { get; set; }
    public string? BranchName { get; set; }
    public int? BranchId { get; set; }
    public bool IsActive { get; set; }
    public DateTime CreatedAt { get; set; }
}

public static class PatientsGrid
{
    public const string Id = "patients";

    public static GridDefinition<PatientListRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Patient.View],
        DefaultSort = new GridSort("createdAt", GridSort.Descending),
        SearchColumns = ["code", "fullName", "phone", "nationalId", "email"],
        Params = new Dictionary<string, GridParam> { ["branchId"] = new(GridParamType.Number), ["isActive"] = new(GridParamType.Boolean) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("code", "Record no."),
            GridColumn.Text("fullName", "Name") with { AlwaysInclude = true },
            GridColumn.Enum("gender", "Sex"),
            GridColumn.Date("dateOfBirth", "Born"),
            GridColumn.Text("bloodGroup", "Blood group"),
            GridColumn.Text("phone", "Phone"),
            GridColumn.Text("email", "Email") with { HiddenByDefault = true },
            GridColumn.Text("nationalId", "National ID") with { HiddenByDefault = true },
            GridColumn.Text("city", "City"),
            GridColumn.Text("branchName", "Branch"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Boolean("isActive", "Active") with { AlwaysInclude = true },
            GridColumn.DateTime("createdAt", "Registered"),
        ],
        Source = ctx => ctx.Db.Patients.Select(p => new PatientListRow
        {
            Id = p.Id,
            Code = p.Code,
            FullName = p.FullName,
            Gender = p.Gender,
            DateOfBirth = p.DateOfBirth,
            BloodGroup = p.BloodGroup,
            Phone = p.Phone,
            Email = p.Email,
            NationalId = p.NationalId,
            City = p.City,
            BranchId = p.BranchId,
            BranchName = ctx.Db.Branches.Where(b => b.Id == p.BranchId).Select(b => b.Name).FirstOrDefault(),
            IsActive = p.IsActive,
            CreatedAt = p.CreatedAt,
        }),
    };
}

public sealed class RecordAccessRow
{
    public long Id { get; set; }
    public DateTime At { get; set; }
    public string? UserName { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string Action { get; set; } = string.Empty;
    public string Resource { get; set; } = string.Empty;
    public string? ResourceId { get; set; }
    public string? Reason { get; set; }
    public string? IpAddress { get; set; }
}

/// <summary>Who opened whose record (spec §15), newest first.</summary>
public static class RecordAccessGrid
{
    public const string Id = "record-accesses";

    public static GridDefinition<RecordAccessRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.AuditLog.View],
        DefaultSort = new GridSort("id", GridSort.Descending),
        SearchColumns = ["userName", "patientName", "patientCode", "reason"],
        Params = new Dictionary<string, GridParam> { ["patientId"] = new(GridParamType.Number), ["action"] = new(GridParamType.Text) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.DateTime("at", "When"),
            GridColumn.Text("userName", "Who"),
            GridColumn.Text("action", "What"),
            GridColumn.Text("resource", "Record"),
            GridColumn.Text("resourceId", "Record id") with { HiddenByDefault = true },
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Text("reason", "Reason"),
            GridColumn.Text("ipAddress", "Address") with { HiddenByDefault = true },
        ],
        Source = ctx =>
        {
            // Who opened a record stays readable after the patient is deleted.
            var rows = ctx.Db.RecordAccesses.IgnoreQueryFilters(QueryFilters.Deleted);
            return rows.Select(a => new RecordAccessRow
            {
                Id = a.Id,
                At = a.At,
                UserName = a.UserName,
                PatientId = a.PatientId,
                PatientCode = a.Patient.Code,
                PatientName = a.Patient.FullName,
                Action = a.Action,
                Resource = a.Resource,
                ResourceId = a.ResourceId,
                Reason = a.Reason,
                IpAddress = a.IpAddress,
            });
        },
    };
}

public sealed class SavePatientRequestValidator : AbstractValidator<SavePatientRequest>
{
    public SavePatientRequestValidator(TimeProvider time)
    {
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(Patient.NameMaxLength);
        RuleFor(x => x.DateOfBirth)
            .Must(d => d is null || (d.Value.Year >= 1890 && d.Value <= DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime.AddDays(1))))
            .WithMessage("That is not a date somebody could have been born on.");
        RuleFor(x => x.Gender).IsInEnum();
        RuleFor(x => x.Phone).MaximumLength(30);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(256).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.NationalId).MaximumLength(50);
        RuleFor(x => x.Address).MaximumLength(500);
        RuleFor(x => x.City).MaximumLength(100);
        RuleFor(x => x.EmergencyContactName).MaximumLength(150);
        RuleFor(x => x.EmergencyContactPhone).MaximumLength(30);
        RuleFor(x => x.EmergencyContactRelation).MaximumLength(50);
        RuleFor(x => x.Notes).MaximumLength(2000);
    }
}

public sealed class SaveHistoryEntryRequestValidator : AbstractValidator<SaveHistoryEntryRequest>
{
    public SaveHistoryEntryRequestValidator()
    {
        RuleFor(x => x.Kind).IsInEnum();
        RuleFor(x => x.Title).NotEmpty().MaximumLength(200);
        RuleFor(x => x.Details).MaximumLength(4000);
        RuleFor(x => x.Relation).MaximumLength(100);
    }
}

public sealed class SaveAllergyRequestValidator : AbstractValidator<SaveAllergyRequest>
{
    public SaveAllergyRequestValidator()
    {
        RuleFor(x => x.Substance).NotEmpty().MaximumLength(200);
        RuleFor(x => x.Category).IsInEnum();
        RuleFor(x => x.Severity).IsInEnum();
        RuleFor(x => x.Reaction).MaximumLength(1000);
    }
}

public sealed class SaveConditionRequestValidator : AbstractValidator<SaveConditionRequest>
{
    public SaveConditionRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(250);
        RuleFor(x => x.Notes).MaximumLength(4000);
    }
}

public sealed class GiveConsentRequestValidator : AbstractValidator<GiveConsentRequest>
{
    public GiveConsentRequestValidator()
    {
        RuleFor(x => x.Type).IsInEnum();
        RuleFor(x => x.GivenBy).NotEmpty().MaximumLength(150);
        RuleFor(x => x.Notes).MaximumLength(1000);
    }
}

public sealed class ReasonRequestValidator : AbstractValidator<ReasonRequest>
{
    public ReasonRequestValidator() => RuleFor(x => x.Reason).NotEmpty().MinimumLength(5).MaximumLength(1000);
}

public sealed class PortalLoginRequestValidator : AbstractValidator<PortalLoginRequest>
{
    public PortalLoginRequestValidator() => RuleFor(x => x.Login).NotEmpty().Length(3, 256);
}
