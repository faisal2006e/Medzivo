using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Posting;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Appointments;

public sealed record AppointmentDto(
    int Id, string Number, int PatientId, string PatientName, string PatientCode, int DoctorId, string DoctorName, int BranchId, string BranchName,
    DateTime StartsAt, DateTime EndsAt, string? Reason, AppointmentStatus Status, DateTime? CheckedInAt, string? CancelReason, int? EncounterId);

public sealed record BookAppointmentRequest(int PatientId, int DoctorId, int? BranchId, DateTime StartsAt, int? Minutes, string? Reason, int? FollowUpId = null);

public sealed record CancelAppointmentRequest(string? Reason, bool NoShow);

public sealed class BookAppointmentRequestValidator : AbstractValidator<BookAppointmentRequest>
{
    public BookAppointmentRequestValidator()
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.DoctorId).GreaterThan(0);
        RuleFor(x => x.StartsAt).NotEmpty();
        RuleFor(x => x.Minutes).InclusiveBetween(5, 480).When(x => x.Minutes is not null);
        RuleFor(x => x.Reason).MaximumLength(500);
    }
}

public sealed class AppointmentRow
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public DateTime StartsAt { get; set; }
    public DateTime EndsAt { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string? PatientPhone { get; set; }
    public int DoctorId { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public int BranchId { get; set; }
    public string BranchName { get; set; } = string.Empty;
    public string? Reason { get; set; }
    public AppointmentStatus Status { get; set; }
    public DateTime? CheckedInAt { get; set; }
}

public static class AppointmentsGrid
{
    public const string Id = "appointments";

    public static GridDefinition<AppointmentRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Appointment.View],
        DefaultSort = new GridSort("startsAt", GridSort.Ascending),
        SearchColumns = ["number", "patientName", "patientCode", "patientPhone", "doctorName"],
        Params = new Dictionary<string, GridParam>
        {
            ["patientId"] = new(GridParamType.Number),
            ["doctorId"] = new(GridParamType.Number),
            ["branchId"] = new(GridParamType.Number),
            ["from"] = new(GridParamType.Date),
            ["to"] = new(GridParamType.Date),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.DateTime("startsAt", "Time"),
            GridColumn.DateTime("endsAt", "Until") with { HiddenByDefault = true },
            GridColumn.Text("number", "Number"),
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Text("patientPhone", "Phone"),
            GridColumn.Number("doctorId", "Doctor id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("doctorName", "Doctor"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Text("branchName", "Branch"),
            GridColumn.Text("reason", "Reason"),
            GridColumn.Enum("status", "Status") with { AlwaysInclude = true },
            GridColumn.DateTime("checkedInAt", "Checked in"),
        ],
        Source = ctx =>
        {
            var rows = ctx.Db.Appointments.AsQueryable();
            if (ctx.Params.ContainsKey("from"))
            {
                var from = BusinessTime.DayStartUtc(ctx.Param<DateOnly>("from"), ctx.BusinessZone);
                rows = rows.Where(a => a.StartsAt >= from);
            }

            if (ctx.Params.ContainsKey("to"))
            {
                var before = BusinessTime.DayStartUtc(ctx.Param<DateOnly>("to").AddDays(1), ctx.BusinessZone);
                rows = rows.Where(a => a.StartsAt < before);
            }

            return rows.Select(a => new AppointmentRow
            {
                Id = a.Id,
                Number = a.Number,
                StartsAt = a.StartsAt,
                EndsAt = a.EndsAt,
                PatientId = a.PatientId,
                PatientCode = a.Patient.Code,
                PatientName = a.Patient.FullName,
                PatientPhone = a.Patient.Phone,
                DoctorId = a.DoctorId,
                DoctorName = a.Doctor.DisplayName,
                BranchId = a.BranchId,
                BranchName = ctx.Db.Branches.Where(b => b.Id == a.BranchId).Select(b => b.Name).FirstOrDefault()!,
                Reason = a.Reason,
                Status = a.Status,
                CheckedInAt = a.CheckedInAt,
            });
        },
    };
}

public sealed class AppointmentService(IAppDbContext db, IDocumentNumberGenerator numbers, IRowLocks locks, RecordKeeper records)
{
    public async Task<AppointmentDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        await db.Appointments.AsNoTracking().Where(a => a.Id == id)
            .Select(a => new AppointmentDto(
                a.Id, a.Number, a.PatientId, a.Patient.FullName, a.Patient.Code, a.DoctorId, a.Doctor.DisplayName, a.BranchId,
                db.Branches.Where(b => b.Id == a.BranchId).Select(b => b.Name).FirstOrDefault()!,
                a.StartsAt, a.EndsAt, a.Reason, a.Status, a.CheckedInAt, a.CancelReason,
                db.Encounters.Where(e => e.AppointmentId == a.Id && e.Status != EncounterStatus.Cancelled).Select(e => (int?)e.Id).FirstOrDefault()))
            .SingleOrDefaultAsync(cancellationToken)
        ?? throw NotFoundException.For("Appointment", id);

    public async Task<AppointmentDto> BookAsync(BookAppointmentRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(request.PatientId, cancellationToken);
        var doctor = await records.RequireDoctorAsync(request.DoctorId, cancellationToken);
        var branchId = await records.BranchAsync(request.BranchId, cancellationToken);
        var startsAt = Utc(request.StartsAt);
        var minutes = request.Minutes ?? doctor.VisitMinutes;

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await EnsureFreeAsync(doctor.Id, startsAt, minutes, null, cancellationToken);
        var appointment = new Appointment(await numbers.NextAsync(SequenceKind.Appointment, cancellationToken), request.PatientId, doctor.Id, branchId, startsAt, minutes, request.Reason);
        db.Appointments.Add(appointment);
        await db.SaveChangesAsync(cancellationToken);
        if (request.FollowUpId is { } followUpId)
        {
            var followUp = await db.FollowUps.SingleOrDefaultAsync(f => f.Id == followUpId && f.PatientId == request.PatientId, cancellationToken) ?? throw NotFoundException.For("Follow-up", followUpId);
            followUp.Book(appointment.Id);
            await db.SaveChangesAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(appointment.Id, cancellationToken);
    }

    public async Task<AppointmentDto> MoveAsync(int id, BookAppointmentRequest request, CancellationToken cancellationToken = default)
    {
        var doctor = await records.RequireDoctorAsync(request.DoctorId, cancellationToken);
        var branchId = await records.BranchAsync(request.BranchId, cancellationToken);
        var startsAt = Utc(request.StartsAt);
        var minutes = request.Minutes ?? doctor.VisitMinutes;
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await EnsureFreeAsync(doctor.Id, startsAt, minutes, id, cancellationToken);
        (await FindAsync(id, cancellationToken)).Reschedule(doctor.Id, branchId, startsAt, minutes, request.Reason);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public Task<AppointmentDto> CheckInAsync(int id, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, a => a.CheckIn(records.Now), cancellationToken);

    public Task<AppointmentDto> CancelAsync(int id, CancelAppointmentRequest request, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, a => a.Cancel(request.Reason, request.NoShow), cancellationToken);

    private async Task<AppointmentDto> ChangeAsync(int id, Action<Appointment> change, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await locks.LockAsync<Appointment>(id, cancellationToken);
        change(await FindAsync(id, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    private async Task<Appointment> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.Appointments.SingleOrDefaultAsync(a => a.Id == id, cancellationToken) ?? throw NotFoundException.For("Appointment", id);

    /// <summary>One doctor, one patient at a time — at whichever branch: the lock makes two bookings of one slot take turns.</summary>
    private async Task EnsureFreeAsync(int doctorId, DateTime startsAt, int minutes, int? except, CancellationToken cancellationToken)
    {
        await locks.LockAsync<Doctor>(doctorId, cancellationToken);
        var endsAt = startsAt.AddMinutes(minutes);
        var taken = await db.Appointments.IgnoreQueryFilters([QueryFilters.Branch]).AnyAsync(
            a => a.DoctorId == doctorId && a.Id != except && a.StartsAt < endsAt && a.EndsAt > startsAt
                && a.Status != AppointmentStatus.Cancelled && a.Status != AppointmentStatus.NoShow,
            cancellationToken);
        if (taken)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "The doctor already has an appointment at this time.", fields: new Dictionary<string, string[]> { ["startsAt"] = ["The doctor already has an appointment at this time."] });
        }
    }

    private static DateTime Utc(DateTime value) => value.Kind == DateTimeKind.Utc ? value : value.ToUniversalTime();
}
