using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Reports;
using MediCore.Domain.Common;
using MediCore.Domain.Email;
using MediCore.Domain.Reports;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Reports.Schedules;

public sealed record ReportScheduleDto(
    int Id,
    string Name,
    string ReportId,
    string ReportName,
    ReportCadence Cadence,
    TimeOnly TimeOfDay,
    DayOfWeek DayOfWeek,
    int DayOfMonth,
    IReadOnlyDictionary<string, string?> Arguments,
    string? DatePreset,
    IReadOnlyList<string> Recipients,
    IReadOnlyList<string> Cc,
    IReadOnlyList<string> Bcc,
    bool SeparateCopies,
    int? EmailTemplateId,
    bool AttachFile,
    bool IsActive,
    string OwnerName,
    bool OwnerCanStillRunIt,
    DateTime NextRunUtc,
    DateTime? LastRunUtc,
    string RowVersion);

public sealed record SaveReportScheduleRequest(
    string Name,
    string ReportId,
    ReportCadence Cadence,
    TimeOnly TimeOfDay,
    DayOfWeek DayOfWeek,
    int DayOfMonth,
    IReadOnlyDictionary<string, string?>? Arguments,
    string? DatePreset,
    IReadOnlyList<string> Recipients,
    bool AttachFile,
    bool IsActive,
    string? RowVersion,
    IReadOnlyList<string>? Cc = null,
    IReadOnlyList<string>? Bcc = null,
    bool SeparateCopies = false,
    int? EmailTemplateId = null);

/// <summary>Sending one now: either for real, or to one address to see what arrives.</summary>
public sealed record RunReportScheduleRequest(bool Test = false, string? To = null);

public sealed record ReportDeliveryDto(
    long Id,
    DateTime RunAtUtc,
    DeliveryResult Result,
    int Rows,
    IReadOnlyList<string> Recipients,
    string? Detail,
    bool IsTest);

/// <summary>
/// Reports that go out by themselves (docs/32 §6): keeping the schedules, and working out when each
/// is next due.
///
/// <para>
/// "Nine o'clock" is nine o'clock <b>in the clinic</b>, so every time is worked out in the business's
/// own zone and kept in UTC. A day that does not exist in the clinic's zone — the hour the clocks go
/// forward — is pushed to the next hour that does, rather than silently skipped.
/// </para>
/// </summary>
public sealed class ReportScheduleService(
    IAppDbContext db,
    ReportsService reports,
    ISettingsService settings,
    ICurrentUser currentUser,
    TimeProvider time)
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<IReadOnlyList<ReportScheduleDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var schedules = await db.ReportSchedules.AsNoTracking().OrderBy(s => s.Name).ToListAsync(cancellationToken);
        return await DescribeAsync(schedules, cancellationToken);
    }

    public async Task<ReportScheduleDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        (await DescribeAsync([await LoadAsync(id, cancellationToken)], cancellationToken))[0];

    public async Task<ReportScheduleDto> CreateAsync(SaveReportScheduleRequest request, CancellationToken cancellationToken = default)
    {
        var owner = currentUser.UserId ?? throw new ForbiddenException("Sign in to schedule a report.");
        await CheckAsync(request, cancellationToken);

        var schedule = new ReportSchedule(request.Name, request.ReportId, owner, Now);
        Apply(schedule, request);
        schedule.Due(await NextRunAsync(schedule, Now, cancellationToken));
        db.ReportSchedules.Add(schedule);
        await db.SaveChangesAsync(cancellationToken);
        return (await DescribeAsync([schedule], cancellationToken))[0];
    }

    public async Task<ReportScheduleDto> UpdateAsync(int id, SaveReportScheduleRequest request, CancellationToken cancellationToken = default)
    {
        var schedule = await LoadAsync(id, cancellationToken);
        db.ExpectRowVersion(schedule, request.RowVersion);
        await CheckAsync(request, cancellationToken);

        Apply(schedule, request);
        schedule.Due(await NextRunAsync(schedule, Now, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
        return (await DescribeAsync([schedule], cancellationToken))[0];
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        db.ReportSchedules.Remove(await LoadAsync(id, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>What became of this schedule's last runs, newest first.</summary>
    public async Task<IReadOnlyList<ReportDeliveryDto>> DeliveriesAsync(int id, CancellationToken cancellationToken = default)
    {
        _ = await LoadAsync(id, cancellationToken);
        var deliveries = await db.ReportDeliveries.AsNoTracking()
            .Where(delivery => delivery.ScheduleId == id)
            .OrderByDescending(delivery => delivery.RunAtUtc)
            .Take(50)
            .ToListAsync(cancellationToken);

        return
        [
            .. deliveries.Select(Describe),
        ];
    }

    /// <summary>One run, as the history list shows it.</summary>
    public static ReportDeliveryDto Describe(ReportDelivery delivery) => new(
        delivery.Id,
        delivery.RunAtUtc,
        delivery.Result,
        delivery.Rows,
        Read(delivery.Recipients),
        delivery.Detail,
        delivery.IsTest);

    /* ── When it is next due ─────────────────────────────────────────────── */

    public async Task<DateTime> NextRunAsync(ReportSchedule schedule, DateTime afterUtc, CancellationToken cancellationToken = default)
    {
        var regional = await settings.GetAsync<RegionalSettings>(cancellationToken);
        return NextRun(schedule, afterUtc, BusinessTime.Resolve(regional.TimeZone));
    }

    /// <summary>The first moment at or after <paramref name="afterUtc"/> that this schedule falls due.</summary>
    public static DateTime NextRun(ReportSchedule schedule, DateTime afterUtc, TimeZoneInfo zone)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(afterUtc, zone);
        var at = schedule.TimeOfDay.ToTimeSpan();
        var candidate = schedule.Cadence switch
        {
            ReportCadence.Weekly => Next(local.Date.AddDays(((int)schedule.DayOfWeek - (int)local.Date.DayOfWeek + 7) % 7) + at, local, days => days.AddDays(7)),
            ReportCadence.Monthly => Next(new DateTime(local.Year, local.Month, schedule.DayOfMonth, 0, 0, 0, DateTimeKind.Unspecified) + at, local, month => month.AddMonths(1)),
            _ => Next(local.Date + at, local, day => day.AddDays(1)),
        };

        // An hour that does not exist in this zone (the clocks went forward) is not a time to send at.
        while (zone.IsInvalidTime(candidate))
        {
            candidate = candidate.AddHours(1);
        }

        return TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(candidate, DateTimeKind.Unspecified), zone);
    }

    private static DateTime Next(DateTime candidate, DateTime local, Func<DateTime, DateTime> advance)
    {
        while (candidate <= local)
        {
            candidate = advance(candidate);
        }

        return candidate;
    }

    /* ── The small print ─────────────────────────────────────────────────── */

    private static void Apply(ReportSchedule schedule, SaveReportScheduleRequest request) =>
        schedule.Set(
            request.Name,
            request.ReportId,
            request.Cadence,
            request.TimeOfDay,
            request.DayOfWeek,
            request.DayOfMonth,
            request.Arguments is { Count: > 0 } ? JsonSerializer.Serialize(request.Arguments, Json) : null,
            string.IsNullOrWhiteSpace(request.DatePreset) ? null : request.DatePreset.Trim(),
            new ReportAudience(
                JsonSerializer.Serialize(Clean(request.Recipients), Json),
                Write(request.Cc),
                Write(request.Bcc),
                request.SeparateCopies),
            request.EmailTemplateId,
            request.AttachFile,
            request.IsActive);

    /// <summary>Addresses as they are kept, or null when there are none — an empty list is noise.</summary>
    private static string? Write(IReadOnlyList<string>? addresses) =>
        Clean(addresses) is { Count: > 0 } some ? JsonSerializer.Serialize(some, Json) : null;

    /// <summary>A schedule nobody could run, or that goes nowhere, is not a schedule worth keeping.</summary>
    private async Task CheckAsync(SaveReportScheduleRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
        {
            throw ValidationFailedException.ForField("name", "Give the schedule a name.");
        }

        var catalogue = await reports.CatalogAsync(cancellationToken);
        if (!catalogue.Reports.Any(report => string.Equals(report.Id, request.ReportId, StringComparison.Ordinal)))
        {
            throw new NotFoundException("There is no such report.");
        }

        var recipients = Clean(request.Recipients);
        if (recipients.Count == 0)
        {
            throw ValidationFailedException.ForField("recipients", "Say who it goes to.");
        }

        var cc = Clean(request.Cc);
        var bcc = Clean(request.Bcc);
        if (recipients.Count + cc.Count + bcc.Count > ReportSchedule.MaxRecipients)
        {
            throw ValidationFailedException.ForField(
                "recipients",
                $"At most {ReportSchedule.MaxRecipients} addresses in all, counting CC and BCC.");
        }

        Addresses("recipients", recipients);
        Addresses("cc", cc);
        Addresses("bcc", bcc);

        if (request.DatePreset is { Length: > 0 } preset && !ReportParameterKinds.RangePresets.Contains(preset))
        {
            throw ValidationFailedException.ForField("datePreset", $"“{preset}” is not a range this can work out each time.");
        }

        if (request.EmailTemplateId is { } templateId && !await db.EmailTemplates.AsNoTracking()
            .AnyAsync(one => one.Id == templateId && one.Kind == EmailTemplateKind.Report && one.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("emailTemplateId", "That email design is not one a report can go out in.");
        }
    }

    private static void Addresses(string field, List<string> addresses)
    {
        foreach (var address in addresses.Where(address => !IsAddress(address)))
        {
            throw ValidationFailedException.ForField(field, $"“{address}” is not an email address.");
        }
    }

    /// <summary>Enough of an address to be worth sending to; the mail server decides the rest.</summary>
    private static bool IsAddress(string value) =>
        value.Length <= ClinicMailbox.AddressMaxLength
        && value.IndexOf('@', StringComparison.Ordinal) is var at and > 0
        && at < value.Length - 1
        && !value.Contains(' ', StringComparison.Ordinal)
        && value.LastIndexOf('.') > at;

    private static List<string> Clean(IReadOnlyList<string>? recipients) =>
        [.. (recipients ?? []).Select(address => address.Trim()).Where(address => address.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase)];

    private async Task<IReadOnlyList<ReportScheduleDto>> DescribeAsync(List<ReportSchedule> schedules, CancellationToken cancellationToken)
    {
        if (schedules.Count == 0)
        {
            return [];
        }

        var owners = await db.Users.AsNoTracking()
            .Where(user => schedules.Select(schedule => schedule.OwnerUserId).Contains(user.Id))
            .Select(user => new { user.Id, user.Username, user.IsActive })
            .ToDictionaryAsync(user => user.Id, cancellationToken);

        var catalogue = await reports.CatalogAsync(cancellationToken);
        var known = catalogue.Reports.ToDictionary(report => report.Id, report => report.Name, StringComparer.Ordinal);

        return
        [
            .. schedules.Select(schedule => new ReportScheduleDto(
                schedule.Id,
                schedule.Name,
                schedule.ReportId,
                known.GetValueOrDefault(schedule.ReportId, schedule.ReportId),
                schedule.Cadence,
                schedule.TimeOfDay,
                schedule.DayOfWeek,
                schedule.DayOfMonth,
                schedule.Arguments is null
                    ? new Dictionary<string, string?>()
                    : JsonSerializer.Deserialize<Dictionary<string, string?>>(schedule.Arguments, Json) ?? [],
                schedule.DatePreset,
                Read(schedule.Recipients),
                schedule.Cc is null ? [] : Read(schedule.Cc),
                schedule.Bcc is null ? [] : Read(schedule.Bcc),
                schedule.SeparateCopies,
                schedule.EmailTemplateId,
                schedule.AttachFile,
                schedule.IsActive,
                owners.GetValueOrDefault(schedule.OwnerUserId)?.Username ?? "(gone)",
                owners.GetValueOrDefault(schedule.OwnerUserId)?.IsActive == true,
                schedule.NextRunUtc,
                schedule.LastRunUtc,
                RowVersions.Encode(schedule.RowVersion))),
        ];
    }

    private static IReadOnlyList<string> Read(string json) =>
        JsonSerializer.Deserialize<List<string>>(json, Json) ?? [];

    private async Task<ReportSchedule> LoadAsync(int id, CancellationToken cancellationToken) =>
        await db.ReportSchedules.FirstOrDefaultAsync(schedule => schedule.Id == id, cancellationToken)
        ?? throw new NotFoundException("There is no such schedule.");
}
