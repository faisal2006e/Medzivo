using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Features.Reports;

/// <summary>The period a dashboard shows, the one before it (for the trend) and how its charts are bucketed.</summary>
public sealed record DashboardPeriodDto(DateOnly From, DateOnly To, DateOnly PreviousFrom, DateOnly PreviousTo, int? BranchId, string Granularity);

public sealed record DashboardTodayDto(DateOnly Date, int Appointments, int Waiting, int InConsultation, int Completed);

public sealed record DashboardPatientsDto(int Total, int New, int PreviousNew);

public sealed record DashboardClinicalDto(int Consultations, int PreviousConsultations, int Unsigned, int MyUnsigned, int FollowUpsDue, int FollowUpsOverdue);

public sealed record DashboardLabDto(int Open, int AwaitingVerification, int Urgent, int MyUnseen);

/// <summary>Each part is there only for a caller who may open the matching screens; null otherwise.</summary>
public sealed record DashboardSummaryDto(DashboardPeriodDto Period, DashboardTodayDto? Today, DashboardPatientsDto? Patients, DashboardClinicalDto? Clinical, DashboardLabDto? Laboratory);

public sealed record DashboardPointDto(DateOnly Period, int Count);

public sealed record DashboardSliceDto(string Name, int Count);

public sealed record DashboardChartsDto(
    DashboardPeriodDto Period,
    IReadOnlyList<DashboardPointDto>? Consultations,
    IReadOnlyList<DashboardSliceDto>? Appointments,
    IReadOnlyList<DashboardSliceDto>? Diagnoses,
    IReadOnlyList<DashboardSliceDto>? Doctors);

/// <summary>The dashboard counts what the caller's own branches hold; "today" is the clinic's today.</summary>
public sealed class DashboardService(IAppDbContext db, ICurrentPermissions currentPermissions, ICurrentUser user, IBusinessClock clock)
{
    public const int TopSize = 8;

    /// <summary>Up to this many days the charts go day by day; longer, month by month.</summary>
    public const int MaxDailyBuckets = 62;

    public async Task<DashboardSummaryDto> SummaryAsync(DateOnly? from, DateOnly? to, int? branchId, CancellationToken cancellationToken = default)
    {
        var granted = await currentPermissions.GetAsync(cancellationToken);
        var today = await clock.TodayAsync(cancellationToken);
        var zone = await clock.TimeZoneAsync(cancellationToken);
        var period = Period(from, to, branchId, today);

        DashboardTodayDto? now = null;
        if (granted.Has(P.Appointment.View))
        {
            var (start, end) = (BusinessTime.DayStartUtc(today, zone), BusinessTime.DayStartUtc(today.AddDays(1), zone));
            var counts = await db.Appointments.Where(a => a.StartsAt >= start && a.StartsAt < end && (branchId == null || a.BranchId == branchId)).GroupBy(a => a.Status).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count, cancellationToken);
            int Of(AppointmentStatus status) => counts.GetValueOrDefault(status);
            now = new DashboardTodayDto(today, counts.Where(c => c.Key != AppointmentStatus.Cancelled).Sum(c => c.Value), Of(AppointmentStatus.CheckedIn), Of(AppointmentStatus.InConsultation), Of(AppointmentStatus.Completed));
        }

        DashboardPatientsDto? patients = null;
        if (granted.Has(P.Patient.View))
        {
            var query = db.Patients.Where(p => branchId == null || p.BranchId == branchId);
            Task<int> NewAsync(DateOnly first, DateOnly last)
            {
                var (start, end) = (BusinessTime.DayStartUtc(first, zone), BusinessTime.DayStartUtc(last.AddDays(1), zone));
                return query.CountAsync(p => p.CreatedAt >= start && p.CreatedAt < end, cancellationToken);
            }

            patients = new DashboardPatientsDto(await query.CountAsync(p => p.IsActive, cancellationToken), await NewAsync(period.From, period.To), await NewAsync(period.PreviousFrom, period.PreviousTo));
        }

        DashboardClinicalDto? clinical = null;
        if (granted.Has(P.Clinical.View))
        {
            var seen = db.Encounters.Where(e => e.Status != EncounterStatus.Cancelled && (branchId == null || e.BranchId == branchId));
            var due = db.FollowUps.Where(f => (f.Status == FollowUpStatus.Planned || f.Status == FollowUpStatus.Booked) && (branchId == null || f.BranchId == branchId));
            clinical = new DashboardClinicalDto(
                await seen.CountAsync(e => e.VisitDate >= period.From && e.VisitDate <= period.To, cancellationToken),
                await seen.CountAsync(e => e.VisitDate >= period.PreviousFrom && e.VisitDate <= period.PreviousTo, cancellationToken),
                await seen.CountAsync(e => e.SignedAt == null, cancellationToken),
                await seen.CountAsync(e => e.SignedAt == null && e.Doctor.UserId == user.UserId, cancellationToken),
                await due.CountAsync(f => f.DueOn == today, cancellationToken),
                await due.CountAsync(f => f.DueOn < today, cancellationToken));
        }

        DashboardLabDto? lab = null;
        if (granted.Has(P.Lab.View))
        {
            var orders = db.LabOrders.Where(o => branchId == null || o.BranchId == branchId);
            var open = orders.Where(o => o.VerifiedAt == null && o.Status != LabOrderStatus.Cancelled);
            lab = new DashboardLabDto(
                await open.CountAsync(cancellationToken),
                await open.CountAsync(o => o.EnteredAt != null, cancellationToken),
                await open.CountAsync(o => o.IsUrgent, cancellationToken),
                await orders.CountAsync(o => o.VerifiedAt != null && o.SeenAt == null && o.Status != LabOrderStatus.Cancelled && o.Doctor.UserId == user.UserId, cancellationToken));
        }

        return new DashboardSummaryDto(period, now, patients, clinical, lab);
    }

    public async Task<DashboardChartsDto> ChartsAsync(DateOnly? from, DateOnly? to, int? branchId, CancellationToken cancellationToken = default)
    {
        var granted = await currentPermissions.GetAsync(cancellationToken);
        var zone = await clock.TimeZoneAsync(cancellationToken);
        var period = Period(from, to, branchId, await clock.TodayAsync(cancellationToken));
        var seen = db.Encounters.Where(e => e.Status != EncounterStatus.Cancelled && e.VisitDate >= period.From && e.VisitDate <= period.To && (branchId == null || e.BranchId == branchId));

        IReadOnlyList<DashboardPointDto>? consultations = null;
        IReadOnlyList<DashboardSliceDto>? diagnoses = null, doctors = null, appointments = null;
        if (granted.Has(P.Clinical.View))
        {
            var days = await seen.GroupBy(e => e.VisitDate).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count, cancellationToken);
            consultations = Buckets(period).Select(b => new DashboardPointDto(b.First, days.Where(d => d.Key >= b.First && d.Key <= b.Last).Sum(d => d.Value))).ToList();
            diagnoses = await seen.SelectMany(e => e.Diagnoses).GroupBy(d => d.Name).Select(g => new { g.Key, Count = g.Count() }).OrderByDescending(g => g.Count).ThenBy(g => g.Key).Take(TopSize)
                .Select(g => new DashboardSliceDto(g.Key, g.Count)).ToListAsync(cancellationToken);
            doctors = await seen.GroupBy(e => e.Doctor.DisplayName).Select(g => new { g.Key, Count = g.Count() }).OrderByDescending(g => g.Count).ThenBy(g => g.Key).Take(TopSize)
                .Select(g => new DashboardSliceDto(g.Key, g.Count)).ToListAsync(cancellationToken);
        }

        if (granted.Has(P.Appointment.View))
        {
            var (start, end) = (BusinessTime.DayStartUtc(period.From, zone), BusinessTime.DayStartUtc(period.To.AddDays(1), zone));
            var states = await db.Appointments.Where(a => a.StartsAt >= start && a.StartsAt < end && (branchId == null || a.BranchId == branchId)).GroupBy(a => a.Status).Select(g => new { g.Key, Count = g.Count() }).ToListAsync(cancellationToken);
            appointments = states.OrderBy(s => s.Key).Select(s => new DashboardSliceDto(JsonNamingPolicy.CamelCase.ConvertName(s.Key.ToString()), s.Count)).ToList();
        }

        return new DashboardChartsDto(period, consultations, appointments, diagnoses, doctors);
    }

    /// <summary>This month when nothing is asked for; the period before is as long, and ends the day before.</summary>
    public static DashboardPeriodDto Period(DateOnly? from, DateOnly? to, int? branchId, DateOnly today)
    {
        var last = to ?? today;
        var first = from ?? new DateOnly(last.Year, last.Month, 1);
        if (last < first)
        {
            throw ValidationFailedException.ForField("to", "The end is before the start.");
        }

        var days = last.DayNumber - first.DayNumber + 1;
        if (days > 731)
        {
            throw ValidationFailedException.ForField("to", "At most two years at a time.");
        }

        return new DashboardPeriodDto(first, last, first.AddDays(-days), first.AddDays(-1), branchId, days <= MaxDailyBuckets ? "day" : "month");
    }

    private static IEnumerable<(DateOnly First, DateOnly Last)> Buckets(DashboardPeriodDto period)
    {
        for (var start = period.From; start <= period.To;)
        {
            var end = period.Granularity == "day" ? start : new DateOnly(start.Year, start.Month, 1).AddMonths(1).AddDays(-1);
            yield return (start, end > period.To ? period.To : end);
            start = end.AddDays(1);
        }
    }
}
