using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Posting;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Laboratory;

public sealed record LabItemDto(int Id, int LabTestId, string TestCode, string TestName, string? Unit, decimal? RangeLow, decimal? RangeHigh, string? RangeText, string? Result, string? ResultNotes, string? Flag);

public sealed record LabOrderDto(
    int Id, string Number, int PatientId, string PatientName, string PatientCode, int DoctorId, string DoctorName, int BranchId, int? EncounterId,
    string? Laboratory, bool IsUrgent, string? Notes, LabOrderStatus Status, DateTime RequestedAt, DateTime? ScheduledFor, DateTime? CollectedAt, string? SampleInfo,
    DateTime? EnteredAt, string? EnteredBy, DateTime? VerifiedAt, string? VerifiedBy, DateTime? ReleasedAt, string? CancelReason,
    IReadOnlyList<LabItemDto> Items, bool IsMine, bool EnteredByMe, string RowVersion);

public sealed record RequestLabRequest(
    int PatientId, int? DoctorId, int? BranchId, int? EncounterId, string? Laboratory, bool IsUrgent, string? Notes, DateTime? ScheduledFor, IReadOnlyList<int> TestIds);

public sealed record CollectSampleRequest(string? SampleInfo);

public sealed record LabResultLine(int ItemId, string? Result, string? Notes);

public sealed record EnterResultsRequest(IReadOnlyList<LabResultLine> Results, string RowVersion);

/// <summary>Verified results the doctor who asked for them has not opened yet (spec §8).</summary>
public sealed record LabNoticeDto(int Id, string Number, int PatientId, string PatientName, DateTime VerifiedAt, bool HasFlags, bool IsUrgent);

public sealed class RequestLabRequestValidator : AbstractValidator<RequestLabRequest>
{
    public RequestLabRequestValidator()
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.Laboratory).MaximumLength(200);
        RuleFor(x => x.Notes).MaximumLength(2000);
        RuleFor(x => x.TestIds).NotEmpty().Must(t => t.Count <= 60).WithMessage("Up to 60 tests.");
    }
}

public sealed class CollectSampleRequestValidator : AbstractValidator<CollectSampleRequest>
{
    public CollectSampleRequestValidator() => RuleFor(x => x.SampleInfo).MaximumLength(500);
}

public sealed class EnterResultsRequestValidator : AbstractValidator<EnterResultsRequest>
{
    public EnterResultsRequestValidator()
    {
        RuleFor(x => x.RowVersion).NotEmpty();
        RuleFor(x => x.Results).NotEmpty().Must(r => r.Select(l => l.ItemId).Distinct().Count() == r.Count).WithMessage("A test appears twice.");
        RuleForEach(x => x.Results).ChildRules(r =>
        {
            r.RuleFor(x => x.Result).MaximumLength(1000);
            r.RuleFor(x => x.Notes).MaximumLength(1000);
        });
    }
}

public sealed class LabOrderRow
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public DateTime RequestedAt { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public int DoctorId { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public int BranchId { get; set; }
    public string? Laboratory { get; set; }
    public int Tests { get; set; }
    public int Flagged { get; set; }
    public bool IsUrgent { get; set; }
    public LabOrderStatus Status { get; set; }
    public DateTime? VerifiedAt { get; set; }
}

public static class LabOrdersGrid
{
    public const string Id = "lab-orders";

    public static GridDefinition<LabOrderRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Lab.View],
        DefaultSort = new GridSort("requestedAt", GridSort.Descending),
        SearchColumns = ["number", "patientName", "patientCode", "doctorName"],
        Params = new Dictionary<string, GridParam>
        {
            ["patientId"] = new(GridParamType.Number), ["doctorId"] = new(GridParamType.Number), ["branchId"] = new(GridParamType.Number),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("number", "Number"),
            GridColumn.DateTime("requestedAt", "Requested"),
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Number("doctorId", "Doctor id") with { HiddenByDefault = true },
            GridColumn.Text("doctorName", "Doctor"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Text("laboratory", "Laboratory"),
            GridColumn.Number("tests", "Tests"),
            GridColumn.Number("flagged", "Outside range"),
            GridColumn.Boolean("isUrgent", "Urgent") with { AlwaysInclude = true },
            GridColumn.Enum("status", "Status") with { AlwaysInclude = true },
            GridColumn.DateTime("verifiedAt", "Verified"),
        ],
        Source = ctx => ctx.Db.LabOrders.Select(o => new LabOrderRow
        {
            Id = o.Id, Number = o.Number, RequestedAt = o.RequestedAt, PatientId = o.PatientId, PatientCode = o.Patient.Code, PatientName = o.Patient.FullName,
            DoctorId = o.DoctorId, DoctorName = o.Doctor.DisplayName, BranchId = o.BranchId, Laboratory = o.Laboratory, Tests = o.Items.Count,
            Flagged = o.Items.Count(i => i.Flag != null), IsUrgent = o.IsUrgent, Status = o.Status, VerifiedAt = o.VerifiedAt,
        }),
    };
}

public sealed class LabOrderService(IAppDbContext db, IDocumentNumberGenerator numbers, IRowLocks locks, ICurrentUser user, RecordKeeper records)
{
    public async Task<LabOrderDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var order = await LoadAsync(id, tracking: true, cancellationToken);
        if (order.Status >= LabOrderStatus.Verified && order.Status != LabOrderStatus.Cancelled && order.Doctor.UserId is not null && order.Doctor.UserId == user.UserId)
        {
            order.MarkSeen(records.Now);
        }

        await records.OpenedAsync(order.PatientId, "Laboratory order", id, order.BranchId, cancellationToken);
        return await ToDtoAsync(order, cancellationToken);
    }

    public async Task<LabOrderDto> RequestAsync(RequestLabRequest r, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(r.PatientId, cancellationToken);
        var visit = await records.VisitAsync(r.EncounterId, r.PatientId, cancellationToken);
        var doctor = await records.RequireDoctorAsync(visit?.DoctorId ?? r.DoctorId, cancellationToken);
        var branchId = await records.BranchAsync(visit?.BranchId ?? r.BranchId, cancellationToken);
        var ids = r.TestIds.Distinct().ToList();
        var tests = await db.LabTests.Where(t => ids.Contains(t.Id) && t.IsActive).ToDictionaryAsync(t => t.Id, cancellationToken);
        if (tests.Count != ids.Count)
        {
            throw ValidationFailedException.ForField("testIds", "One of these tests is no longer offered.");
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var order = new LabOrder(
            await numbers.NextAsync(SequenceKind.LabOrder, cancellationToken), r.PatientId, doctor.Id, branchId, visit?.Id, r.Laboratory, r.IsUrgent, r.Notes,
            r.ScheduledFor?.ToUniversalTime(), records.Now, ids.Select(id => new LabOrderItem(tests[id])));
        db.LabOrders.Add(order);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await ToDtoAsync(await LoadAsync(order.Id, tracking: false, cancellationToken), cancellationToken);
    }

    public Task<LabOrderDto> CollectAsync(int id, CollectSampleRequest r, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, o => o.Collect(r.SampleInfo, records.UserId, records.Now), cancellationToken);

    public Task<LabOrderDto> StartAsync(int id, CancellationToken cancellationToken = default) => ChangeAsync(id, o => o.Start(), cancellationToken);

    public Task<LabOrderDto> EnterAsync(int id, EnterResultsRequest r, CancellationToken cancellationToken = default) =>
        ChangeAsync(
            id,
            o =>
            {
                db.ExpectRowVersion(o, r.RowVersion);
                o.EnterResults(r.Results.ToDictionary(l => l.ItemId, l => (l.Result, l.Notes)), records.UserId, records.Now);
            },
            cancellationToken);

    public Task<LabOrderDto> VerifyAsync(int id, bool accept, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, o => { if (accept) o.Verify(records.UserId, records.Now); else o.Reject(); }, cancellationToken);

    public Task<LabOrderDto> ReleaseAsync(int id, CancellationToken cancellationToken = default) => ChangeAsync(id, o => o.Release(records.Now), cancellationToken);

    public Task<LabOrderDto> CancelAsync(int id, string reason, CancellationToken cancellationToken = default) => ChangeAsync(id, o => o.Cancel(reason), cancellationToken);

    public async Task<IReadOnlyList<LabNoticeDto>> NoticesAsync(CancellationToken cancellationToken = default) =>
        await db.LabOrders.AsNoTracking()
            .Where(o => o.Doctor.UserId == user.UserId && o.SeenAt == null && (o.Status == LabOrderStatus.Verified || o.Status == LabOrderStatus.Released))
            .OrderByDescending(o => o.IsUrgent).ThenBy(o => o.VerifiedAt).Take(50)
            .Select(o => new LabNoticeDto(o.Id, o.Number, o.PatientId, o.Patient.FullName, o.VerifiedAt!.Value, o.Items.Any(i => i.Flag != null), o.IsUrgent))
            .ToListAsync(cancellationToken);

    /// <summary>What a trend is drawn from: a test's numeric, verified results for one patient, oldest first.</summary>
    public async Task<IReadOnlyList<LabTrendPointDto>> TrendAsync(int patientId, int testId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var rows = await (from o in db.LabOrders.AsNoTracking()
                          where o.PatientId == patientId && (o.Status == LabOrderStatus.Verified || o.Status == LabOrderStatus.Released)
                          from i in o.Items
                          where i.LabTestId == testId && i.Result != null
                          orderby o.VerifiedAt
                          select new { At = o.CollectedAt ?? o.RequestedAt, i.Result, i.Unit, i.Flag }).ToListAsync(cancellationToken);
        return rows
            .Select(r => decimal.TryParse(r.Result, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var value) ? new LabTrendPointDto(r.At, value, r.Unit, r.Flag) : null)
            .OfType<LabTrendPointDto>().ToList();
    }

    private async Task<LabOrderDto> ChangeAsync(int id, Action<LabOrder> change, CancellationToken cancellationToken)
    {
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            await locks.LockAsync<LabOrder>(id, cancellationToken);
            change(await LoadAsync(id, tracking: true, cancellationToken));
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        return await ToDtoAsync(await LoadAsync(id, tracking: false, cancellationToken), cancellationToken);
    }

    private async Task<LabOrder> LoadAsync(int id, bool tracking, CancellationToken cancellationToken)
    {
        var query = db.LabOrders.Include(o => o.Items).Include(o => o.Patient).Include(o => o.Doctor);
        return await (tracking ? query : query.AsNoTracking()).SingleOrDefaultAsync(o => o.Id == id, cancellationToken) ?? throw NotFoundException.For("Laboratory order", id);
    }

    private async Task<LabOrderDto> ToDtoAsync(LabOrder o, CancellationToken cancellationToken)
    {
        var names = await db.Users.IgnoreQueryFilters(QueryFilters.Deleted).Where(u => u.Id == o.EnteredBy || u.Id == o.VerifiedBy).ToDictionaryAsync(u => u.Id, u => u.FullName, cancellationToken);
        string? Name(int? id) => id is { } key ? names.GetValueOrDefault(key) : null;
        return new LabOrderDto(
            o.Id, o.Number, o.PatientId, o.Patient.FullName, o.Patient.Code, o.DoctorId, o.Doctor.DisplayName, o.BranchId, o.EncounterId, o.Laboratory, o.IsUrgent, o.Notes, o.Status,
            o.RequestedAt, o.ScheduledFor, o.CollectedAt, o.SampleInfo, o.EnteredAt, Name(o.EnteredBy), o.VerifiedAt, Name(o.VerifiedBy), o.ReleasedAt, o.CancelReason,
            o.Items.OrderBy(i => i.Id).Select(i => new LabItemDto(i.Id, i.LabTestId, i.TestCode, i.TestName, i.Unit, i.RangeLow, i.RangeHigh, i.RangeText, i.Result, i.ResultNotes, i.Flag)).ToList(),
            o.Doctor.UserId is not null && o.Doctor.UserId == user.UserId, o.EnteredBy is not null && o.EnteredBy == user.UserId, RowVersions.Encode(o.RowVersion));
    }
}

public sealed record LabTrendPointDto(DateTime At, decimal Value, string? Unit, string? Flag);
