using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Reports;

/// <summary>
/// What the reports share (docs/16 §1): the common filters and rows as dictionaries. Every query is
/// EF Core LINQ over the caller's own branches — the context's branch filter is never lifted here,
/// so a report counts what its reader may open and nothing else.
/// </summary>
public abstract class SqlReport(IAppDbContext db) : IReport
{
    protected IAppDbContext Db => db;

    public abstract ReportDescriptor Descriptor { get; }

    public abstract Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default);

    /// <summary>The run's dates; only called by reports whose date range is required.</summary>
    protected static (DateOnly From, DateOnly To) Range(ReportRun run) =>
        (run.From ?? throw new InvalidOperationException("The report has no start date."), run.To ?? throw new InvalidOperationException("The report has no end date."));

    /// <summary>Consultations of the run's dates, branch and doctor; a cancelled one did not happen.</summary>
    protected IQueryable<Encounter> Encounters(ReportRun run) => Encounters(db, run);

    public static IQueryable<Encounter> Encounters(IAppDbContext db, ReportRun run)
    {
        var (from, to) = Range(run);
        var rows = db.Encounters.AsNoTracking().Where(e => e.VisitDate >= from && e.VisitDate <= to && e.Status != EncounterStatus.Cancelled);
        if (run.BranchId is { } branch) rows = rows.Where(e => e.BranchId == branch);
        if (run.DoctorId is { } doctor) rows = rows.Where(e => e.DoctorId == doctor);
        if (run.PatientId is { } patient) rows = rows.Where(e => e.PatientId == patient);
        return rows;
    }

    public static IQueryable<Appointment> Appointments(IAppDbContext db, ReportRun run)
    {
        var (from, to) = (run.FromUtc(), run.ToUtcExclusive());
        var rows = db.Appointments.AsNoTracking().Where(a => a.StartsAt >= from && a.StartsAt < to);
        if (run.BranchId is { } branch) rows = rows.Where(a => a.BranchId == branch);
        if (run.DoctorId is { } doctor) rows = rows.Where(a => a.DoctorId == doctor);
        if (run.PatientId is { } patient) rows = rows.Where(a => a.PatientId == patient);
        return rows;
    }

    /// <summary>Signed or dispensed prescriptions: a draft was never prescribed.</summary>
    public static IQueryable<Prescription> Prescriptions(IAppDbContext db, ReportRun run)
    {
        var (from, to) = Range(run);
        var rows = db.Prescriptions.AsNoTracking().Where(p => p.IssuedOn >= from && p.IssuedOn <= to && (p.Status == PrescriptionStatus.Signed || p.Status == PrescriptionStatus.Dispensed));
        if (run.BranchId is { } branch) rows = rows.Where(p => p.BranchId == branch);
        if (run.DoctorId is { } doctor) rows = rows.Where(p => p.DoctorId == doctor);
        if (run.PatientId is { } patient) rows = rows.Where(p => p.PatientId == patient);
        return rows;
    }

    public static IQueryable<LabOrder> LabOrders(IAppDbContext db, ReportRun run)
    {
        var (from, to) = (run.FromUtc(), run.ToUtcExclusive());
        var rows = db.LabOrders.AsNoTracking().Where(o => o.RequestedAt >= from && o.RequestedAt < to && o.Status != LabOrderStatus.Cancelled);
        if (run.BranchId is { } branch) rows = rows.Where(o => o.BranchId == branch);
        if (run.DoctorId is { } doctor) rows = rows.Where(o => o.DoctorId == doctor);
        if (run.PatientId is { } patient) rows = rows.Where(o => o.PatientId == patient);
        return rows;
    }

    /* ── Values ──────────────────────────────────────────────────────────── */

    protected static IReadOnlyDictionary<string, object?> Row(params (string Key, object? Value)[] cells) =>
        cells.ToDictionary(cell => cell.Key, cell => cell.Value, StringComparer.Ordinal);

    /// <summary><paramref name="part"/> as a percentage of <paramref name="whole"/>, one place; none of nothing.</summary>
    protected static decimal? Percent(decimal part, decimal whole) =>
        whole == 0 ? null : decimal.Round(part * 100m / whole, 1, MidpointRounding.AwayFromZero);

    protected static string Camel(Enum value) => JsonNamingPolicy.CamelCase.ConvertName(value.ToString());

    protected static ReportFigure Count(string key, string label, int value, string? tone = null) => new(key, label, value, ReportColumnTypes.Number, tone);

    protected static Dictionary<string, object?> Totals(params (string Key, object? Value)[] totals) =>
        totals.ToDictionary(t => t.Key, t => t.Value, StringComparer.Ordinal);

    /// <summary>A whole result kept in memory (it is grouped, so it is short), cut where the viewer stops.</summary>
    protected static ReportData Whole(ReportRun run, IReadOnlyList<ReportColumn> columns, IReadOnlyList<IReadOnlyDictionary<string, object?>> rows, IReadOnlyList<ReportFigure> summary, Dictionary<string, object?>? totals = null, ReportChart? chart = null) =>
        new() { Columns = columns, Rows = rows.Take(run.MaxRows + 1).ToList(), TotalRows = rows.Count, Summary = summary, Totals = totals ?? [], Chart = chart };
}

/// <summary>The questions reports ask, spelled once.</summary>
public static class Ask
{
    public static ReportParameter Dates(string preset = "month") => new(ReportParameterKinds.DateRange, Required: true, Default: preset);

    public static readonly ReportParameter AsOf = new(ReportParameterKinds.Date, Required: true, Default: "today");
    public static readonly ReportParameter Branch = new(ReportParameterKinds.Branch);
    public static readonly ReportParameter Doctor = new(ReportParameterKinds.Doctor);
    public static readonly ReportParameter Patient = new(ReportParameterKinds.Patient);
}
