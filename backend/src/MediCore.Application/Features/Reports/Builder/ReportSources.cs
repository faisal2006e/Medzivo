using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Reports;
using MediCore.Application.Common.Security;
using MediCore.Domain.Clinical;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;
using T = MediCore.Application.Common.Reports.ReportColumnTypes;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>A table of the clinic's own rows that reports may be built on (docs/32 §1).</summary>
public interface IReportSource
{
    ReportSourceDescriptor Descriptor { get; }

    /// <summary>Runs a blueprint over it. The blueprint has already been checked against the descriptor.</summary>
    Task<ReportData> RunAsync(ReportBlueprint blueprint, ReportRun run, CancellationToken cancellationToken = default);

    /// <summary>Refuses a blueprint this source cannot answer, saying which part of it is the trouble.</summary>
    void Check(ReportBlueprint blueprint);
}

/// <summary>
/// A source over one row type. What it declares — its fields, their types, the permission each one
/// needs — is the whole of what a report built on it may say; the compiler never looks anywhere else.
/// </summary>
public abstract class ReportSource<TRow>(IAppDbContext db) : IReportSource
    where TRow : class, new()
{
    private GridDefinition<TRow>? _grid;

    protected IAppDbContext Db => db;

    public abstract ReportSourceDescriptor Descriptor { get; }

    /// <summary>The rows, with the run's own questions (its dates, its branch) already applied.</summary>
    protected abstract IQueryable<TRow> Rows(ReportRun run);

    /// <summary>
    /// The source as the grid engine sees it, so that a report's filters are a grid's filters: the
    /// same operators, the same coercion, the same refusal of a column the caller may not see.
    /// </summary>
    internal GridDefinition<TRow> Grid => _grid ??= new GridDefinition<TRow>
    {
        Id = Descriptor.Id,
        DefaultSort = new GridSort(Descriptor.Fields[0].Key, GridSort.Ascending),
        Columns =
        [
            .. Descriptor.Fields.Select(one => new GridColumn
            {
                Field = one.Key,
                Type = one.Filtering,
                DisplayName = one.Label,
                RequiresPermission = one.Requires,
            }),
        ],
        Source = _ => throw new NotSupportedException("A report source is not run as a grid."),
    };

    public Task<ReportData> RunAsync(ReportBlueprint blueprint, ReportRun run, CancellationToken cancellationToken = default) =>
        ReportCompiler.RunAsync(Rows(run), Grid, Descriptor, blueprint, run, cancellationToken);

    public void Check(ReportBlueprint blueprint) => ReportBlueprintCheck.Check(Descriptor, blueprint);
}

/* ── The clinic's own tables ─────────────────────────────────────────────── */

internal static class Fields
{
    public static ReportField Text(string key, string label, string type = T.Text) => new() { Key = key, Label = label, Type = type, Filtering = GridColumnType.Text };

    public static ReportField Date(string key, string label) => new() { Key = key, Label = label, Type = T.Date, Filtering = GridColumnType.Date };

    public static ReportField Moment(string key, string label) => new() { Key = key, Label = label, Type = T.DateTime, Filtering = GridColumnType.DateTime, Groupable = false };

    public static ReportField Number(string key, string label, bool sum = true) => new() { Key = key, Label = label, Type = T.Number, Filtering = GridColumnType.Number, Groupable = !sum, Summable = sum };

    public static ReportField Status(string key, string label, string vocabulary) => new() { Key = key, Label = label, Type = T.Status, Filtering = GridColumnType.Enum, Vocabulary = vocabulary };
}

public sealed class PatientReportRow
{
    public string Code { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public Gender Gender { get; set; }
    public DateOnly? DateOfBirth { get; set; }
    public string? BloodGroup { get; set; }
    public string? City { get; set; }
    public string? BranchName { get; set; }
    public DateTime RegisteredAt { get; set; }
    public int Consultations { get; set; }
}

public sealed class PatientsSource(IAppDbContext db) : ReportSource<PatientReportRow>(db)
{
    public override ReportSourceDescriptor Descriptor { get; } = new()
    {
        Id = "patients", Name = "Patients", Description = "One row per patient: who they are, where they registered and how often they were seen.",
        Category = ReportCategories.Patients, Permissions = [P.Report.Patients], Parameters = [Ask.Branch],
        Fields =
        [
            Fields.Text("code", "Record no.", T.Code), Fields.Text("fullName", "Patient"), Fields.Status("gender", "Gender", ReportVocabularies.Gender), Fields.Date("dateOfBirth", "Date of birth"),
            Fields.Text("bloodGroup", "Blood group"), Fields.Text("city", "City"), Fields.Text("branchName", "Branch"), Fields.Moment("registeredAt", "Registered"), Fields.Number("consultations", "Consultations"),
        ],
    };

    protected override IQueryable<PatientReportRow> Rows(ReportRun run)
    {
        var patients = Db.Patients.AsNoTracking();
        if (run.BranchId is { } branch) patients = patients.Where(p => p.BranchId == branch);
        return patients.Select(p => new PatientReportRow
        {
            Code = p.Code, FullName = p.FullName, Gender = p.Gender, DateOfBirth = p.DateOfBirth, BloodGroup = p.BloodGroup, City = p.City,
            BranchName = Db.Branches.Where(b => b.Id == p.BranchId).Select(b => b.Name).FirstOrDefault(), RegisteredAt = p.CreatedAt,
            Consultations = Db.Encounters.Count(e => e.PatientId == p.Id && e.Status != EncounterStatus.Cancelled),
        });
    }
}

public sealed class AppointmentReportRow
{
    public DateTime StartsAt { get; set; }
    public string Number { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string DoctorName { get; set; } = string.Empty;
    public string? BranchName { get; set; }
    public AppointmentStatus Status { get; set; }
    public string? Reason { get; set; }
    public int Appointments { get; set; }
}

public sealed class AppointmentsSource(IAppDbContext db) : ReportSource<AppointmentReportRow>(db)
{
    public override ReportSourceDescriptor Descriptor { get; } = new()
    {
        Id = "appointments", Name = "Appointments", Description = "One row per appointment and what became of it.",
        Category = ReportCategories.Patients, Permissions = [P.Report.Patients], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor, Ask.Patient],
        Fields =
        [
            Fields.Moment("startsAt", "Time"), Fields.Text("number", "Number", T.Code), Fields.Text("patientName", "Patient"), Fields.Text("doctorName", "Doctor"), Fields.Text("branchName", "Branch"),
            Fields.Status("status", "Status", ReportVocabularies.AppointmentStatus), Fields.Text("reason", "Reason"), Fields.Number("appointments", "Appointments"),
        ],
    };

    protected override IQueryable<AppointmentReportRow> Rows(ReportRun run) => SqlReport.Appointments(Db, run).Select(a => new AppointmentReportRow
    {
        StartsAt = a.StartsAt, Number = a.Number, PatientName = a.Patient.FullName, DoctorName = a.Doctor.DisplayName,
        BranchName = Db.Branches.Where(b => b.Id == a.BranchId).Select(b => b.Name).FirstOrDefault(), Status = a.Status, Reason = a.Reason, Appointments = 1,
    });
}

public sealed class EncounterReportRow
{
    public DateOnly VisitDate { get; set; }
    public string Number { get; set; } = string.Empty;
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public Gender Gender { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public string? Speciality { get; set; }
    public string? BranchName { get; set; }
    public EncounterStatus Status { get; set; }
    public string? PrimaryDiagnosis { get; set; }
    public DateOnly? FollowUpOn { get; set; }
    public int Consultations { get; set; }
}

public sealed class EncountersSource(IAppDbContext db) : ReportSource<EncounterReportRow>(db)
{
    public override ReportSourceDescriptor Descriptor { get; } = new()
    {
        Id = "consultations", Name = "Consultations", Description = "One row per consultation: the patient, the doctor, the main diagnosis and where the record stands.",
        Category = ReportCategories.Clinical, Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor, Ask.Patient],
        Fields =
        [
            Fields.Date("visitDate", "Date"), Fields.Text("number", "Number", T.Code), Fields.Text("patientCode", "Record no.", T.Code), Fields.Text("patientName", "Patient"),
            Fields.Status("gender", "Gender", ReportVocabularies.Gender), Fields.Text("doctorName", "Doctor"), Fields.Text("speciality", "Speciality"), Fields.Text("branchName", "Branch"),
            Fields.Status("status", "Status", ReportVocabularies.EncounterStatus), Fields.Text("primaryDiagnosis", "Main diagnosis"), Fields.Date("followUpOn", "Follow-up"), Fields.Number("consultations", "Consultations"),
        ],
    };

    protected override IQueryable<EncounterReportRow> Rows(ReportRun run) => SqlReport.Encounters(Db, run).Select(e => new EncounterReportRow
    {
        VisitDate = e.VisitDate, Number = e.Number, PatientCode = e.Patient.Code, PatientName = e.Patient.FullName, Gender = e.Patient.Gender, DoctorName = e.Doctor.DisplayName, Speciality = e.Doctor.Speciality,
        BranchName = Db.Branches.Where(b => b.Id == e.BranchId).Select(b => b.Name).FirstOrDefault(), Status = e.Status,
        PrimaryDiagnosis = e.Diagnoses.Where(d => d.IsPrimary).Select(d => d.Name).FirstOrDefault(), FollowUpOn = e.FollowUpOn, Consultations = 1,
    });
}

public sealed class PrescribedReportRow
{
    public DateOnly IssuedOn { get; set; }
    public string Number { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string DoctorName { get; set; } = string.Empty;
    public string MedicineName { get; set; } = string.Empty;
    public string? GenericName { get; set; }
    public string? Strength { get; set; }
    public string? Form { get; set; }
    public string? Route { get; set; }
    public string? Frequency { get; set; }
    public string? Duration { get; set; }
    public int Lines { get; set; }
}

public sealed class PrescribedSource(IAppDbContext db) : ReportSource<PrescribedReportRow>(db)
{
    public override ReportSourceDescriptor Descriptor { get; } = new()
    {
        Id = "prescribed-medicines", Name = "Prescribed medicines", Description = "One row per medicine on a signed prescription.",
        Category = ReportCategories.Clinical, Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor, Ask.Patient],
        Fields =
        [
            Fields.Date("issuedOn", "Date"), Fields.Text("number", "Prescription", T.Code), Fields.Text("patientName", "Patient"), Fields.Text("doctorName", "Doctor"), Fields.Text("medicineName", "Medicine"),
            Fields.Text("genericName", "Generic name"), Fields.Text("strength", "Strength"), Fields.Text("form", "Form"), Fields.Text("route", "Route"), Fields.Text("frequency", "Frequency"), Fields.Text("duration", "Duration"),
            Fields.Number("lines", "Times prescribed"),
        ],
    };

    protected override IQueryable<PrescribedReportRow> Rows(ReportRun run) =>
        from p in SqlReport.Prescriptions(Db, run)
        from i in p.Items
        select new PrescribedReportRow
        {
            IssuedOn = p.IssuedOn, Number = p.Number, PatientName = p.Patient.FullName, DoctorName = p.Doctor.DisplayName, MedicineName = i.MedicineName, GenericName = i.GenericName, Strength = i.Strength,
            Form = i.Form, Route = i.Route, Frequency = i.Frequency, Duration = i.Duration, Lines = 1,
        };
}

public sealed class LabResultReportRow
{
    public DateTime RequestedAt { get; set; }
    public string Number { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string DoctorName { get; set; } = string.Empty;
    public string TestCode { get; set; } = string.Empty;
    public string TestName { get; set; } = string.Empty;
    public string? Result { get; set; }
    public string? Unit { get; set; }
    public string? Flag { get; set; }
    public LabOrderStatus Status { get; set; }
    public DateTime? VerifiedAt { get; set; }
    public int Tests { get; set; }
}

/// <summary>A result is shown once it is verified: until then it is nobody's to report on.</summary>
public sealed class LabResultsSource(IAppDbContext db) : ReportSource<LabResultReportRow>(db)
{
    public override ReportSourceDescriptor Descriptor { get; } = new()
    {
        Id = "lab-results", Name = "Laboratory results", Description = "One row per test asked for, with its verified result.",
        Category = ReportCategories.Laboratory, Permissions = [P.Report.Laboratory], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor, Ask.Patient],
        Fields =
        [
            Fields.Moment("requestedAt", "Requested"), Fields.Text("number", "Order", T.Code), Fields.Text("patientName", "Patient"), Fields.Text("doctorName", "Doctor"), Fields.Text("testCode", "Code", T.Code),
            Fields.Text("testName", "Test"), Fields.Text("result", "Result"), Fields.Text("unit", "Unit"), Fields.Text("flag", "Outside range"), Fields.Status("status", "Status", ReportVocabularies.LabOrderStatus),
            Fields.Moment("verifiedAt", "Verified"), Fields.Number("tests", "Tests"),
        ],
    };

    protected override IQueryable<LabResultReportRow> Rows(ReportRun run) =>
        from o in SqlReport.LabOrders(Db, run)
        from i in o.Items
        select new LabResultReportRow
        {
            RequestedAt = o.RequestedAt, Number = o.Number, PatientName = o.Patient.FullName, DoctorName = o.Doctor.DisplayName, TestCode = i.TestCode, TestName = i.TestName,
            Result = o.VerifiedAt != null ? i.Result : null, Unit = i.Unit, Flag = o.VerifiedAt != null ? i.Flag : null, Status = o.Status, VerifiedAt = o.VerifiedAt, Tests = 1,
        };
}
