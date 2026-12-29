using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Encounters;

public sealed record FollowUpDto(
    int Id, int PatientId, string PatientName, int DoctorId, string DoctorName, int BranchId, int? EncounterId, int? AppointmentId,
    DateOnly DueOn, string? Goals, string? Instructions, FollowUpStatus Status, string? Outcome);

public sealed record PlanFollowUpRequest(int PatientId, int? DoctorId, int? BranchId, int? EncounterId, DateOnly DueOn, string? Goals, string? Instructions);

public sealed record CloseFollowUpRequest(bool Completed, string? Outcome);

public sealed class PlanFollowUpRequestValidator : AbstractValidator<PlanFollowUpRequest>
{
    public PlanFollowUpRequestValidator()
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.DueOn).NotEmpty();
        RuleFor(x => x.Goals).MaximumLength(4000);
        RuleFor(x => x.Instructions).MaximumLength(4000);
    }
}

public sealed class FollowUpRow
{
    public int Id { get; set; }
    public DateOnly DueOn { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string? PatientPhone { get; set; }
    public int DoctorId { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public string? Goals { get; set; }
    public string? Instructions { get; set; }
    public FollowUpStatus Status { get; set; }
    public bool IsOverdue { get; set; }
}

public static class FollowUpsGrid
{
    public const string Id = "follow-ups";

    public static GridDefinition<FollowUpRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Clinical.View],
        DefaultSort = new GridSort("dueOn", GridSort.Ascending),
        SearchColumns = ["patientName", "patientCode", "patientPhone", "doctorName"],
        Params = new Dictionary<string, GridParam> { ["patientId"] = new(GridParamType.Number), ["doctorId"] = new(GridParamType.Number) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Date("dueOn", "Due"),
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient") with { AlwaysInclude = true },
            GridColumn.Text("patientPhone", "Phone"),
            GridColumn.Number("doctorId", "Doctor id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("doctorName", "Doctor"),
            GridColumn.Text("goals", "Goals"),
            GridColumn.Text("instructions", "Instructions"),
            GridColumn.Enum("status", "Status") with { AlwaysInclude = true },
            GridColumn.Boolean("isOverdue", "Overdue"),
        ],
        Source = ctx =>
        {
            var today = ctx.BusinessToday;
            return ctx.Db.FollowUps.Select(f => new FollowUpRow
            {
                Id = f.Id, DueOn = f.DueOn, PatientId = f.PatientId, PatientCode = f.Patient.Code, PatientName = f.Patient.FullName, PatientPhone = f.Patient.Phone,
                DoctorId = f.DoctorId, DoctorName = f.Doctor.DisplayName, Goals = f.Goals, Instructions = f.Instructions, Status = f.Status,
                IsOverdue = f.DueOn < today && (f.Status == FollowUpStatus.Planned || f.Status == FollowUpStatus.Booked),
            });
        },
    };
}

public sealed class FollowUpService(IAppDbContext db, RecordKeeper records)
{
    public async Task<FollowUpDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        await db.FollowUps.AsNoTracking().Where(f => f.Id == id)
            .Select(f => new FollowUpDto(f.Id, f.PatientId, f.Patient.FullName, f.DoctorId, f.Doctor.DisplayName, f.BranchId, f.EncounterId, f.AppointmentId, f.DueOn, f.Goals, f.Instructions, f.Status, f.Outcome))
            .SingleOrDefaultAsync(cancellationToken)
        ?? throw NotFoundException.For("Follow-up", id);

    public async Task<FollowUpDto> PlanAsync(PlanFollowUpRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(request.PatientId, cancellationToken);
        var visit = await records.VisitAsync(request.EncounterId, request.PatientId, cancellationToken);
        var doctor = await records.RequireDoctorAsync(visit?.DoctorId ?? request.DoctorId, cancellationToken);
        var branchId = await records.BranchAsync(visit?.BranchId ?? request.BranchId, cancellationToken);
        var followUp = new FollowUp(request.PatientId, branchId, doctor.Id, visit?.Id, request.DueOn, request.Goals, request.Instructions);
        db.FollowUps.Add(followUp);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(followUp.Id, cancellationToken);
    }

    public async Task<FollowUpDto> UpdateAsync(int id, PlanFollowUpRequest request, CancellationToken cancellationToken = default)
    {
        (await FindAsync(id, cancellationToken)).Update(request.DueOn, request.Goals, request.Instructions);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<FollowUpDto> CloseAsync(int id, CloseFollowUpRequest request, CancellationToken cancellationToken = default)
    {
        (await FindAsync(id, cancellationToken)).Close(request.Completed, request.Outcome);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    private async Task<FollowUp> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.FollowUps.SingleOrDefaultAsync(f => f.Id == id, cancellationToken) ?? throw NotFoundException.For("Follow-up", id);
}
