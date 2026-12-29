using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Encounters;

public sealed record RecordVitalsRequest(
    int PatientId, int? EncounterId, int? BranchId, DateTime? MeasuredAt,
    int? Systolic, int? Diastolic, int? Pulse, decimal? TemperatureC, int? RespiratoryRate, int? Spo2, decimal? WeightKg, decimal? HeightCm, decimal? GlucoseMgDl, int? PainScore, string? Notes);

public sealed record VitalSetDto(
    int Id, DateTime MeasuredAt, int? Systolic, int? Diastolic, int? Pulse, decimal? TemperatureC, int? RespiratoryRate, int? Spo2,
    decimal? WeightKg, decimal? HeightCm, decimal? Bmi, decimal? GlucoseMgDl, int? PainScore, string? Notes, string? RecordedBy, DateTime? VoidedAt, string? VoidReason);

/// <summary>The limits only catch slips of the finger — a pulse of 720 — and say nothing about what is healthy (spec §5).</summary>
public sealed class RecordVitalsRequestValidator : AbstractValidator<RecordVitalsRequest>
{
    public RecordVitalsRequestValidator(TimeProvider time)
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.Systolic).InclusiveBetween(30, 320);
        RuleFor(x => x.Diastolic).InclusiveBetween(10, 220);
        RuleFor(x => x.Diastolic).NotNull().When(x => x.Systolic is not null).WithMessage("Enter both blood pressure figures.");
        RuleFor(x => x.Systolic).NotNull().When(x => x.Diastolic is not null).WithMessage("Enter both blood pressure figures.");
        RuleFor(x => x.Systolic).GreaterThan(x => x.Diastolic).When(x => x is { Systolic: not null, Diastolic: not null }).WithMessage("The first figure is the higher one.");
        RuleFor(x => x.Pulse).InclusiveBetween(10, 350);
        RuleFor(x => x.TemperatureC).InclusiveBetween(20m, 46m);
        RuleFor(x => x.RespiratoryRate).InclusiveBetween(1, 120);
        RuleFor(x => x.Spo2).InclusiveBetween(20, 100);
        RuleFor(x => x.WeightKg).InclusiveBetween(0.2m, 500m);
        RuleFor(x => x.HeightCm).InclusiveBetween(20m, 280m);
        RuleFor(x => x.GlucoseMgDl).InclusiveBetween(5m, 2000m);
        RuleFor(x => x.PainScore).InclusiveBetween(0, 10);
        RuleFor(x => x.Notes).MaximumLength(1000);
        RuleFor(x => x.MeasuredAt).Must(at => at is null || at.Value.ToUniversalTime() <= time.GetUtcNow().UtcDateTime.AddMinutes(5)).WithMessage("That time has not come yet.");
        RuleFor(x => x)
            .Must(x => x.Systolic is not null || x.Pulse is not null || x.TemperatureC is not null || x.RespiratoryRate is not null || x.Spo2 is not null
                || x.WeightKg is not null || x.HeightCm is not null || x.GlucoseMgDl is not null || x.PainScore is not null)
            .OverridePropertyName("systolic").WithMessage("Enter at least one reading.");
    }
}

public sealed class VitalRow
{
    public int Id { get; set; }
    public DateTime MeasuredAt { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public int? Systolic { get; set; }
    public int? Diastolic { get; set; }
    public int? Pulse { get; set; }
    public decimal? TemperatureC { get; set; }
    public int? RespiratoryRate { get; set; }
    public int? Spo2 { get; set; }
    public decimal? WeightKg { get; set; }
    public decimal? HeightCm { get; set; }
    public decimal? Bmi { get; set; }
    public decimal? GlucoseMgDl { get; set; }
    public string? RecordedBy { get; set; }
}

public static class VitalsGrid
{
    public const string Id = "vitals";

    public static GridDefinition<VitalRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Clinical.View],
        DefaultSort = new GridSort("measuredAt", GridSort.Descending),
        SearchColumns = ["patientName", "patientCode"],
        Params = new Dictionary<string, GridParam> { ["patientId"] = new(GridParamType.Number) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.DateTime("measuredAt", "Measured"),
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Number("systolic", "Systolic (mmHg)"),
            GridColumn.Number("diastolic", "Diastolic (mmHg)"),
            GridColumn.Number("pulse", "Pulse (/min)"),
            GridColumn.Number("temperatureC", "Temp. (°C)"),
            GridColumn.Number("respiratoryRate", "Resp. (/min)"),
            GridColumn.Number("spo2", "SpO2 (%)"),
            GridColumn.Number("weightKg", "Weight (kg)"),
            GridColumn.Number("heightCm", "Height (cm)"),
            GridColumn.Number("bmi", "BMI (kg/m²)"),
            GridColumn.Number("glucoseMgDl", "Glucose (mg/dL)"),
            GridColumn.Text("recordedBy", "Recorded by"),
        ],
        Source = ctx => ctx.Db.VitalSets.Where(v => v.VoidedAt == null).Select(v => new VitalRow
        {
            Id = v.Id, MeasuredAt = v.MeasuredAt, PatientId = v.PatientId, PatientCode = v.Patient.Code, PatientName = v.Patient.FullName,
            Systolic = v.Systolic, Diastolic = v.Diastolic, Pulse = v.Pulse, TemperatureC = v.TemperatureC, RespiratoryRate = v.RespiratoryRate, Spo2 = v.Spo2,
            WeightKg = v.WeightKg, HeightCm = v.HeightCm, Bmi = v.Bmi, GlucoseMgDl = v.GlucoseMgDl,
            RecordedBy = ctx.Db.Users.Where(u => u.Id == v.CreatedBy).Select(u => u.FullName).FirstOrDefault(),
        }),
    };
}

public sealed class VitalsService(IAppDbContext db, RecordKeeper records)
{
    public async Task<IReadOnlyList<VitalSetDto>> ForPatientAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var sets = await Query(patientId).Take(200).ToListAsync(cancellationToken);
        await records.OpenedAsync(patientId, "Vitals", null, null, cancellationToken);
        return sets;
    }

    public async Task<IReadOnlyList<VitalSetDto>> RecordAsync(RecordVitalsRequest r, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(r.PatientId, cancellationToken);
        var visit = await records.VisitAsync(r.EncounterId, r.PatientId, cancellationToken);
        var branchId = await records.BranchAsync(visit?.BranchId ?? r.BranchId, cancellationToken);
        db.VitalSets.Add(new VitalSet(
            r.PatientId, branchId, visit?.Id, r.MeasuredAt?.ToUniversalTime() ?? records.Now,
            new VitalReadings(r.Systolic, r.Diastolic, r.Pulse, r.TemperatureC, r.RespiratoryRate, r.Spo2, r.WeightKg, r.HeightCm, r.GlucoseMgDl, r.PainScore), r.Notes));
        await db.SaveChangesAsync(cancellationToken);
        return await Query(r.PatientId).Take(200).ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<VitalSetDto>> VoidAsync(int id, string reason, CancellationToken cancellationToken = default)
    {
        var set = await db.VitalSets.SingleOrDefaultAsync(v => v.Id == id, cancellationToken) ?? throw NotFoundException.For("Readings", id);
        set.Void(reason, records.Now);
        await db.SaveChangesAsync(cancellationToken);
        return await Query(set.PatientId).Take(200).ToListAsync(cancellationToken);
    }

    private IQueryable<VitalSetDto> Query(int patientId) =>
        db.VitalSets.AsNoTracking().Where(v => v.PatientId == patientId).OrderByDescending(v => v.MeasuredAt).ThenByDescending(v => v.Id).Select(v => new VitalSetDto(
            v.Id, v.MeasuredAt, v.Systolic, v.Diastolic, v.Pulse, v.TemperatureC, v.RespiratoryRate, v.Spo2, v.WeightKg, v.HeightCm, v.Bmi, v.GlucoseMgDl, v.PainScore, v.Notes,
            db.Users.Where(u => u.Id == v.CreatedBy).Select(u => u.FullName).FirstOrDefault(), v.VoidedAt, v.VoidReason));
}
