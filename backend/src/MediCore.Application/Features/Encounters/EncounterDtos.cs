using FluentValidation;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Domain.Clinical;

namespace MediCore.Application.Features.Encounters;

public sealed record StartEncounterRequest(int? PatientId, int? DoctorId, int? BranchId, int? AppointmentId);

public sealed record DiagnosisLine(int? DiagnosisId, string? Code, string Name, bool IsPrimary, bool IsConfirmed, string? Notes);

public sealed record SaveEncounterRequest(
    string? ChiefComplaint, string? Symptoms, string? HistoryOfPresentIllness, string? PastHistory, string? Examination, string? Findings,
    string? Assessment, string? TreatmentPlan, string? Advice, string? DoctorNotes, DateOnly? FollowUpOn, int? TemplateId, string? TemplateValues,
    IReadOnlyList<DiagnosisLine> Diagnoses, string RowVersion);

public sealed record AmendEncounterRequest(string Section, string? Text, string Reason);

public sealed record AmendmentDto(int Id, string Section, string? Before, string? After, string Reason, string UserName, DateTime At);

public sealed record EncounterDto(
    int Id, string Number, int PatientId, string PatientName, string PatientCode, int DoctorId, string DoctorName, int BranchId, string BranchName, int? AppointmentId,
    DateTime StartedAt, DateOnly VisitDate, EncounterStatus Status,
    string? ChiefComplaint, string? Symptoms, string? HistoryOfPresentIllness, string? PastHistory, string? Examination, string? Findings,
    string? Assessment, string? TreatmentPlan, string? Advice, string? DoctorNotes, DateOnly? FollowUpOn, int? TemplateId, string? TemplateValues,
    IReadOnlyList<DiagnosisLine> Diagnoses, IReadOnlyList<AmendmentDto> Amendments,
    DateTime? SignedAt, DateTime? ReleasedAt, string? CancelReason, string RowVersion,
    /// <summary>The caller is the doctor this record belongs to.</summary>
    bool IsMine,
    /// <summary>For a signed record: whether it still reads as it did when it was signed or amended.</summary>
    bool? IsIntact);

public sealed class EncounterRow
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public DateOnly VisitDate { get; set; }
    public DateTime StartedAt { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public int DoctorId { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public int BranchId { get; set; }
    public string BranchName { get; set; } = string.Empty;
    public string? ChiefComplaint { get; set; }
    public string? PrimaryDiagnosis { get; set; }
    public EncounterStatus Status { get; set; }
    public DateTime? SignedAt { get; set; }
    public DateOnly? FollowUpOn { get; set; }
}

public static class EncountersGrid
{
    public const string Id = "encounters";

    public static GridDefinition<EncounterRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Clinical.View],
        DefaultSort = new GridSort("startedAt", GridSort.Descending),
        SearchColumns = ["number", "patientName", "patientCode", "doctorName", "chiefComplaint"],
        Params = new Dictionary<string, GridParam>
        {
            ["patientId"] = new(GridParamType.Number), ["doctorId"] = new(GridParamType.Number), ["branchId"] = new(GridParamType.Number),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("number", "Number"),
            GridColumn.Date("visitDate", "Date"),
            GridColumn.DateTime("startedAt", "Started") with { HiddenByDefault = true },
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Number("doctorId", "Doctor id") with { HiddenByDefault = true },
            GridColumn.Text("doctorName", "Doctor"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Text("branchName", "Branch"),
            GridColumn.Text("chiefComplaint", "Complaint"),
            GridColumn.Text("primaryDiagnosis", "Diagnosis"),
            GridColumn.Enum("status", "Status") with { AlwaysInclude = true },
            GridColumn.DateTime("signedAt", "Signed"),
            GridColumn.Date("followUpOn", "Follow-up") with { HiddenByDefault = true },
        ],
        Source = ctx => ctx.Db.Encounters.Select(e => new EncounterRow
        {
            Id = e.Id,
            Number = e.Number,
            VisitDate = e.VisitDate,
            StartedAt = e.StartedAt,
            PatientId = e.PatientId,
            PatientCode = e.Patient.Code,
            PatientName = e.Patient.FullName,
            DoctorId = e.DoctorId,
            DoctorName = e.Doctor.DisplayName,
            BranchId = e.BranchId,
            BranchName = ctx.Db.Branches.Where(b => b.Id == e.BranchId).Select(b => b.Name).FirstOrDefault()!,
            ChiefComplaint = e.ChiefComplaint,
            PrimaryDiagnosis = e.Diagnoses.OrderByDescending(d => d.IsPrimary).ThenBy(d => d.Id).Select(d => d.Name).FirstOrDefault(),
            Status = e.Status,
            SignedAt = e.SignedAt,
            FollowUpOn = e.FollowUpOn,
        }),
    };
}

public sealed class SaveEncounterRequestValidator : AbstractValidator<SaveEncounterRequest>
{
    private const int Long = 20_000;

    public SaveEncounterRequestValidator()
    {
        RuleFor(x => x.ChiefComplaint).MaximumLength(1000);
        RuleFor(x => x.Symptoms).MaximumLength(Long);
        RuleFor(x => x.HistoryOfPresentIllness).MaximumLength(Long);
        RuleFor(x => x.PastHistory).MaximumLength(Long);
        RuleFor(x => x.Examination).MaximumLength(Long);
        RuleFor(x => x.Findings).MaximumLength(Long);
        RuleFor(x => x.Assessment).MaximumLength(Long);
        RuleFor(x => x.TreatmentPlan).MaximumLength(Long);
        RuleFor(x => x.Advice).MaximumLength(Long);
        RuleFor(x => x.DoctorNotes).MaximumLength(Long);
        RuleFor(x => x.TemplateValues).MaximumLength(50_000);
        RuleFor(x => x.RowVersion).NotEmpty();
        RuleFor(x => x.Diagnoses).NotNull().Must(d => d.Count <= 30).WithMessage("Up to 30 diagnoses.");
        RuleForEach(x => x.Diagnoses).ChildRules(d =>
        {
            d.RuleFor(x => x.Name).NotEmpty().MaximumLength(250);
            d.RuleFor(x => x.Code).MaximumLength(20);
            d.RuleFor(x => x.Notes).MaximumLength(1000);
        });
    }
}

public sealed class AmendEncounterRequestValidator : AbstractValidator<AmendEncounterRequest>
{
    public AmendEncounterRequestValidator()
    {
        RuleFor(x => x.Section).Must(s => Encounter.Sections.Contains(s)).WithMessage("That is not a section of a consultation.");
        RuleFor(x => x.Text).MaximumLength(20_000);
        RuleFor(x => x.Reason).NotEmpty().MinimumLength(5).MaximumLength(1000);
    }
}
