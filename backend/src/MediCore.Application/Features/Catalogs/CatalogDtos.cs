using System.Text.RegularExpressions;
using FluentValidation;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Domain.Clinical;

namespace MediCore.Application.Features.Catalogs;

public sealed record DiagnosisDto(int Id, string Code, string Name, string? Category, bool IsActive);

public sealed record SaveDiagnosisRequest(string Code, string Name, string? Category, bool IsActive = true);

public sealed record MedicineDto(int Id, string Name, string? GenericName, string? Strength, string? Form, string? Route, string? Manufacturer, bool IsActive);

public sealed record SaveMedicineRequest(string Name, string? GenericName, string? Strength, string? Form, string? Route, string? Manufacturer, bool IsActive = true);

public sealed record LabTestDto(int Id, string Code, string Name, string? Category, string? Sample, string? Unit, decimal? RangeLow, decimal? RangeHigh, string? RangeText, bool IsActive);

public sealed record SaveLabTestRequest(string Code, string Name, string? Category, string? Sample, string? Unit, decimal? RangeLow, decimal? RangeHigh, string? RangeText, bool IsActive = true);

public sealed record ClinicalTemplateDto(int Id, string Name, ClinicalTemplateKind Kind, string? Speciality, IReadOnlyList<TemplateSection> Sections, bool IsActive);

public sealed record SaveClinicalTemplateRequest(string Name, ClinicalTemplateKind Kind, string? Speciality, IReadOnlyList<TemplateSection> Sections, bool IsActive = true);

public sealed record PrescriptionTemplateDto(int Id, string Name, bool IsShared, IReadOnlyList<PrescriptionLine> Items);

public sealed record SavePrescriptionTemplateRequest(string Name, bool IsShared, IReadOnlyList<PrescriptionLine> Items);

public sealed record DoctorDto(
    int Id, int? UserId, string? Username, string DisplayName, string? Speciality, string? Qualifications, string? RegistrationNumber,
    string? Phone, string? Email, int VisitMinutes, int? LetterPadId, string? SignatureUrl, bool IsActive);

public sealed record SaveDoctorRequest(
    int? UserId, string DisplayName, string? Speciality, string? Qualifications, string? RegistrationNumber, string? Phone, string? Email, int VisitMinutes, int? LetterPadId);

public sealed class DiagnosisRow
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Category { get; set; }
    public bool IsActive { get; set; }
}

public sealed class MedicineRow
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? GenericName { get; set; }
    public string? Strength { get; set; }
    public string? Form { get; set; }
    public string? Route { get; set; }
    public string? Manufacturer { get; set; }
    public bool IsActive { get; set; }
}

public sealed class LabTestRow
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Category { get; set; }
    public string? Sample { get; set; }
    public string? Unit { get; set; }
    public decimal? RangeLow { get; set; }
    public decimal? RangeHigh { get; set; }
    public string? RangeText { get; set; }
    public bool IsActive { get; set; }
}

public sealed class ClinicalTemplateRow
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public ClinicalTemplateKind Kind { get; set; }
    public string? Speciality { get; set; }
    public bool IsActive { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class DoctorRow
{
    public int Id { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public string? Speciality { get; set; }
    public string? Qualifications { get; set; }
    public string? RegistrationNumber { get; set; }
    public string? Phone { get; set; }
    public string? Username { get; set; }
    public bool HasSignature { get; set; }
    public bool IsActive { get; set; }
}

public static class CatalogGrids
{
    private static readonly GridColumn Id = GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true };
    private static readonly GridColumn Active = GridColumn.Boolean("isActive", "Active") with { AlwaysInclude = true };
    private static readonly Dictionary<string, GridParam> ByActive = new() { ["isActive"] = new(GridParamType.Boolean) };

    public static GridDefinition<DiagnosisRow> Diagnoses { get; } = new()
    {
        Id = "diagnoses",
        ViewPermissions = [Permissions.Catalog.Manage, Permissions.Clinical.View],
        DefaultSort = new GridSort("code", GridSort.Ascending),
        SearchColumns = ["code", "name", "category"],
        Params = ByActive,
        Columns = [Id, GridColumn.Text("code", "Code"), GridColumn.Text("name", "Diagnosis"), GridColumn.Text("category", "Category"), Active],
        Source = ctx => ctx.Db.Diagnoses.Select(d => new DiagnosisRow { Id = d.Id, Code = d.Code, Name = d.Name, Category = d.Category, IsActive = d.IsActive }),
    };

    public static GridDefinition<MedicineRow> Medicines { get; } = new()
    {
        Id = "medicines",
        ViewPermissions = [Permissions.Catalog.Manage, Permissions.Prescription.View],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["name", "genericName", "manufacturer"],
        Params = ByActive,
        Columns =
        [
            Id, GridColumn.Text("name", "Medicine"), GridColumn.Text("genericName", "Generic name"), GridColumn.Text("strength", "Strength"), GridColumn.Text("form", "Form"),
            GridColumn.Text("route", "Route"), GridColumn.Text("manufacturer", "Manufacturer"), Active,
        ],
        Source = ctx => ctx.Db.Medicines.Select(m => new MedicineRow
        {
            Id = m.Id, Name = m.Name, GenericName = m.GenericName, Strength = m.Strength, Form = m.Form, Route = m.Route, Manufacturer = m.Manufacturer, IsActive = m.IsActive,
        }),
    };

    public static GridDefinition<LabTestRow> LabTests { get; } = new()
    {
        Id = "lab-tests",
        ViewPermissions = [Permissions.Catalog.Manage, Permissions.Lab.View],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["code", "name", "category"],
        Params = ByActive,
        Columns =
        [
            Id, GridColumn.Text("code", "Code"), GridColumn.Text("name", "Test"), GridColumn.Text("category", "Category"), GridColumn.Text("sample", "Sample"),
            GridColumn.Text("unit", "Unit"), GridColumn.Number("rangeLow", "From"), GridColumn.Number("rangeHigh", "To"), GridColumn.Text("rangeText", "Range in words"), Active,
        ],
        Source = ctx => ctx.Db.LabTests.Select(t => new LabTestRow
        {
            Id = t.Id, Code = t.Code, Name = t.Name, Category = t.Category, Sample = t.Sample, Unit = t.Unit, RangeLow = t.RangeLow, RangeHigh = t.RangeHigh, RangeText = t.RangeText, IsActive = t.IsActive,
        }),
    };

    public static GridDefinition<ClinicalTemplateRow> Templates { get; } = new()
    {
        Id = "clinical-templates",
        ViewPermissions = [Permissions.Catalog.Templates, Permissions.Encounter.Write],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["name", "speciality"],
        Params = ByActive,
        Columns = [Id, GridColumn.Text("name", "Template"), GridColumn.Enum("kind", "For"), GridColumn.Text("speciality", "Speciality"), Active, GridColumn.DateTime("createdAt", "Created")],
        Source = ctx => ctx.Db.ClinicalTemplates.Select(t => new ClinicalTemplateRow
        {
            Id = t.Id, Name = t.Name, Kind = t.Kind, Speciality = t.Speciality, IsActive = t.IsActive, CreatedAt = t.CreatedAt,
        }),
    };

    public static GridDefinition<DoctorRow> Doctors { get; } = new()
    {
        Id = "doctors",
        ViewPermissions = [Permissions.Doctor.Manage],
        DefaultSort = new GridSort("displayName", GridSort.Ascending),
        SearchColumns = ["displayName", "speciality", "registrationNumber", "username"],
        Params = ByActive,
        Columns =
        [
            Id, GridColumn.Text("displayName", "Doctor"), GridColumn.Text("speciality", "Speciality"), GridColumn.Text("qualifications", "Qualifications"),
            GridColumn.Text("registrationNumber", "Registration"), GridColumn.Text("phone", "Phone"), GridColumn.Text("username", "Signs in as"), GridColumn.Boolean("hasSignature", "Signature"), Active,
        ],
        Source = ctx => ctx.Db.Doctors.Select(d => new DoctorRow
        {
            Id = d.Id, DisplayName = d.DisplayName, Speciality = d.Speciality, Qualifications = d.Qualifications, RegistrationNumber = d.RegistrationNumber, Phone = d.Phone,
            Username = d.User != null ? d.User.Username : null, HasSignature = d.SignaturePath != null, IsActive = d.IsActive,
        }),
    };
}

public sealed class SaveDiagnosisRequestValidator : AbstractValidator<SaveDiagnosisRequest>
{
    public SaveDiagnosisRequestValidator()
    {
        RuleFor(x => x.Code).NotEmpty().MaximumLength(20);
        RuleFor(x => x.Name).NotEmpty().MaximumLength(250);
        RuleFor(x => x.Category).MaximumLength(100);
    }
}

public sealed class SaveMedicineRequestValidator : AbstractValidator<SaveMedicineRequest>
{
    public SaveMedicineRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        RuleFor(x => x.GenericName).MaximumLength(200);
        RuleFor(x => x.Strength).MaximumLength(50);
        RuleFor(x => x.Form).MaximumLength(50);
        RuleFor(x => x.Route).MaximumLength(50);
        RuleFor(x => x.Manufacturer).MaximumLength(150);
    }
}

public sealed class SaveLabTestRequestValidator : AbstractValidator<SaveLabTestRequest>
{
    public SaveLabTestRequestValidator()
    {
        RuleFor(x => x.Code).NotEmpty().MaximumLength(20);
        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        RuleFor(x => x.Category).MaximumLength(100);
        RuleFor(x => x.Sample).MaximumLength(100);
        RuleFor(x => x.Unit).MaximumLength(30);
        RuleFor(x => x.RangeText).MaximumLength(200);
    }
}

public sealed partial class SaveClinicalTemplateRequestValidator : AbstractValidator<SaveClinicalTemplateRequest>
{
    public SaveClinicalTemplateRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(100);
        RuleFor(x => x.Kind).IsInEnum();
        RuleFor(x => x.Speciality).MaximumLength(100);
        RuleFor(x => x.Sections).NotEmpty().Must(s => s.Count <= 20).WithMessage("Up to 20 sections.");
        RuleFor(x => x.Sections)
            .Must(s => s.All(one => !string.IsNullOrWhiteSpace(one.Title) && one.Title.Length <= 100 && one.Fields is { Count: > 0 and <= 50 }))
            .WithMessage("Every section needs a title and between 1 and 50 fields.")
            .Must(s => s.SelectMany(one => one.Fields ?? []).All(f => f.Key is not null && Key().IsMatch(f.Key) && !string.IsNullOrWhiteSpace(f.Label) && f.Label.Length <= 150))
            .WithMessage("Every field needs a label.")
            .Must(s => s.SelectMany(one => one.Fields ?? []).Select(f => f.Key).Distinct(StringComparer.Ordinal).Count() == s.Sum(one => one.Fields?.Count ?? 0))
            .WithMessage("Two fields have the same key.")
            .Must(s => s.SelectMany(one => one.Fields ?? []).All(f => TemplateFields.Types.Contains(f.Type) && (f.Type != "choice" || f.Options is { Count: >= 2 and <= 50 })))
            .WithMessage("A choice needs at least two options.")
            .When(x => x.Sections is not null, ApplyConditionTo.AllValidators);
    }

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9_]{0,59}$")]
    private static partial Regex Key();
}

public sealed class PrescriptionLineValidator : AbstractValidator<PrescriptionLine>
{
    public PrescriptionLineValidator()
    {
        RuleFor(x => x.MedicineName).NotEmpty().MaximumLength(200);
        RuleFor(x => x.GenericName).MaximumLength(200);
        RuleFor(x => x.Strength).MaximumLength(50);
        RuleFor(x => x.Form).MaximumLength(50);
        RuleFor(x => x.Dose).MaximumLength(100);
        RuleFor(x => x.Route).MaximumLength(50);
        RuleFor(x => x.Frequency).MaximumLength(100);
        RuleFor(x => x.Duration).MaximumLength(100);
        RuleFor(x => x.Quantity).MaximumLength(50);
        RuleFor(x => x.Meal).IsInEnum();
        RuleFor(x => x.Instructions).MaximumLength(500);
        RuleFor(x => x.InstructionsUrdu).MaximumLength(500);
    }
}

public sealed class SavePrescriptionTemplateRequestValidator : AbstractValidator<SavePrescriptionTemplateRequest>
{
    public SavePrescriptionTemplateRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(100);
        RuleFor(x => x.Items).NotEmpty().Must(i => i.Count <= 50);
        RuleForEach(x => x.Items).SetValidator(new PrescriptionLineValidator());
    }
}

public sealed class SaveDoctorRequestValidator : AbstractValidator<SaveDoctorRequest>
{
    public SaveDoctorRequestValidator()
    {
        RuleFor(x => x.DisplayName).NotEmpty().MaximumLength(Doctor.NameMaxLength);
        RuleFor(x => x.Speciality).MaximumLength(100);
        RuleFor(x => x.Qualifications).MaximumLength(300);
        RuleFor(x => x.RegistrationNumber).MaximumLength(50);
        RuleFor(x => x.Phone).MaximumLength(30);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(256).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.VisitMinutes).InclusiveBetween(5, 240);
    }
}
