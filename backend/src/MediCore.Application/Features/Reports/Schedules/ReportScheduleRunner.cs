using System.Globalization;
using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Email;
using MediCore.Domain.Email;
using MediCore.Domain.Settings;
using MediCore.Domain.Common;
using MediCore.Domain.Reports;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace MediCore.Application.Features.Reports.Schedules;

/// <summary>What one look at a clinic's schedules came to, for the log.</summary>
public sealed record ScheduleTick(int Ran, int Sent, int Failed);

/// <summary>
/// Sending the reports that are due (docs/32 §6). One look at one clinic; the job behind it decides
/// how often, and which clinics. The same code sends the ones somebody asks for by hand, so that a
/// test arrives looking exactly like the real evening's post.
///
/// <para>
/// <b>A run is claimed before any work is done</b> — the next time is written and saved first — so
/// two nodes never send the same report twice, and a crash half way through loses the run rather
/// than repeating it. A clinic would rather miss one evening's email than get yesterday's twice.
/// </para>
///
/// <para>
/// <b>Every run is somebody's.</b> A run by the clock is the schedule's owner's, with their
/// permissions looked up afresh, so a schedule cannot put into an inbox something its owner may no
/// longer see — and stops the day their account is switched off. A run somebody asks for is
/// <b>theirs</b>, for the same reason: the button must not become a way to read figures your own
/// role does not allow.
/// </para>
/// </summary>
public sealed class ReportScheduleRunner(
    IAppDbContext db,
    ReportsService reports,
    ReportScheduleService schedules,
    ClinicMailService mail,
    EmailTemplateService templates,
    ISettingsService settings,
    IEmailSender sender,
    IPermissionCache permissions,
    IUserSessionCache sessions,
    BranchScope scope,
    ICurrentUser currentUser,
    IBusinessClock clock,
    TimeProvider time,
    ILogger<ReportScheduleRunner> logger)
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public async Task<ScheduleTick> TickAsync(CancellationToken cancellationToken = default)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var due = await db.ReportSchedules
            .Where(schedule => schedule.IsActive && schedule.NextRunUtc <= now)
            .OrderBy(schedule => schedule.NextRunUtc)
            .ToListAsync(cancellationToken);

        var (ran, sent, failed) = (0, 0, 0);
        foreach (var schedule in due)
        {
            if (!await ClaimAsync(schedule, now, cancellationToken))
            {
                continue;
            }

            ran++;
            try
            {
                var delivery = await SendAsync(schedule, now, schedule.OwnerUserId, byTheClock: true, null, cancellationToken);
                if (delivery.Result is DeliveryResult.Sent or DeliveryResult.Empty)
                {
                    sent++;
                }
                else
                {
                    failed++;
                }
            }
            catch (Exception problem) when (problem is not OperationCanceledException)
            {
                failed++;
                logger.LogError(problem, "The schedule {Schedule} could not be sent", schedule.Name);
                await RecordAsync(schedule, now, DeliveryResult.Failed, 0, [], problem.Message, false, cancellationToken);
            }
        }

        return new ScheduleTick(ran, sent, failed);
    }

    /// <summary>
    /// Sends one now, because somebody pressed the button: either to its own recipients, or — as a
    /// test — to one address, marked so that nobody mistakes it for the real thing.
    ///
    /// <para>
    /// It does not touch when the schedule is next due. Running one by hand at four o'clock is not a
    /// reason for the nine o'clock post to be skipped.
    /// </para>
    /// </summary>
    public async Task<ReportDeliveryDto> RunNowAsync(
        int id,
        RunReportScheduleRequest request,
        CancellationToken cancellationToken = default)
    {
        var schedule = await db.ReportSchedules.FirstOrDefaultAsync(one => one.Id == id, cancellationToken)
            ?? throw new NotFoundException("There is no such schedule.");

        var me = currentUser.UserId ?? throw new ForbiddenException("Sign in to run a report.");
        string? test = null;
        if (request.Test)
        {
            test = request.To?.Trim();
            if (string.IsNullOrEmpty(test))
            {
                throw ValidationFailedException.ForField("to", "Say where the test should go.");
            }

            if (test.Contains(',', StringComparison.Ordinal) || test.Contains(';', StringComparison.Ordinal))
            {
                throw ValidationFailedException.ForField("to", "One address for a test. Use Run now to send it to everybody.");
            }
        }

        var delivery = await SendAsync(schedule, time.GetUtcNow().UtcDateTime, me, byTheClock: false, test, cancellationToken);
        return ReportScheduleService.Describe(delivery);
    }

    /// <summary>Takes the run by moving the schedule on. A second node finds it already moved.</summary>
    private async Task<bool> ClaimAsync(ReportSchedule schedule, DateTime now, CancellationToken cancellationToken)
    {
        schedule.Claim(await schedules.NextRunAsync(schedule, now, cancellationToken), now);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            // Somebody else has it. Nothing to do and nothing to say.
            return false;
        }
    }

    private async Task<ReportDelivery> SendAsync(
        ReportSchedule schedule,
        DateTime now,
        int runAsUserId,
        bool byTheClock,
        string? testAddress,
        CancellationToken cancellationToken)
    {
        var audience = Audience.Of(schedule, testAddress);
        var who = await db.Users.AsNoTracking()
            .Where(user => user.Id == runAsUserId)
            .Select(user => new { user.Username, user.IsActive, user.RoleId })
            .FirstOrDefaultAsync(cancellationToken);

        if (who is not { IsActive: true })
        {
            return await RecordAsync(
                schedule,
                now,
                DeliveryResult.Refused,
                0,
                audience.Everyone,
                byTheClock ? "Whoever made this schedule can no longer sign in." : "Your account can no longer run this.",
                audience.IsTest,
                cancellationToken);
        }

        // A run by the clock reads what its owner may read: their branches, looked up afresh.
        if (byTheClock && await sessions.GetAsync(runAsUserId, cancellationToken) is { } session)
        {
            scope.Load(session, now);
        }

        var report = await reports.FindAsync(schedule.ReportId, cancellationToken);
        if (report is null)
        {
            return await RecordAsync(schedule, now, DeliveryResult.Refused, 0, audience.Everyone, "The report this schedule sends is gone.", audience.IsTest, cancellationToken);
        }

        var granted = await permissions.GetAsync(who.RoleId, cancellationToken);
        if (!report.Descriptor.AvailableTo(granted))
        {
            return await RecordAsync(schedule, now, DeliveryResult.Refused, 0, audience.Everyone, $"{who.Username} may no longer run this report.", audience.IsTest, cancellationToken);
        }

        ReportResultDto result;
        try
        {
            result = await reports.RunAsync(
                report,
                new ReportArguments(await ArgumentsAsync(schedule, cancellationToken)),
                export: true,
                new ReportRunAs(granted, who.Username),
                cancellationToken);
        }
        catch (Exception problem) when (problem is DomainException)
        {
            return await RecordAsync(schedule, now, DeliveryResult.Refused, 0, audience.Everyone, problem.Message, audience.IsTest, cancellationToken);
        }

        var account = await mail.AccountAsync(cancellationToken);
        if (account is null)
        {
            return await RecordAsync(schedule, now, DeliveryResult.Failed, result.Rows.Count, audience.Everyone, "The clinic has no mailbox switched on, so nothing was sent.", audience.IsTest, cancellationToken);
        }

        var message = await DressAsync(schedule, result, cancellationToken);
        if (audience.IsTest)
        {
            message = message.AsTest();
        }

        var problems = new List<string>();
        if (audience.SeparateCopies)
        {
            // One message each: a report of a clinic's takings is nobody else's business, and a
            // recipient list in the header tells every reader who else is on it.
            foreach (var recipient in audience.Everyone)
            {
                var answer = await sender.SendAsync(account, message.To(recipient), cancellationToken);
                if (!answer.Sent)
                {
                    problems.Add($"{recipient}: {answer.Message}");
                }
            }
        }
        else
        {
            var answer = await sender.SendAsync(account, message.ToEverybody(audience.To, audience.Cc, audience.Bcc), cancellationToken);
            if (!answer.Sent)
            {
                problems.Add(answer.Message);
            }
        }

        return problems.Count > 0
            ? await RecordAsync(schedule, now, DeliveryResult.Failed, result.Rows.Count, audience.Everyone, string.Join("; ", problems), audience.IsTest, cancellationToken)
            : await RecordAsync(
                schedule,
                now,
                result.Rows.Count == 0 ? DeliveryResult.Empty : DeliveryResult.Sent,
                result.Rows.Count,
                audience.Everyone,
                null,
                audience.IsTest,
                cancellationToken);
    }

    /// <summary>
    /// The message itself: the email this schedule was given (docs/33), the clinic's default one where
    /// it was given none, and the plain report layout where the clinic has designed nothing — which is
    /// what every clinic gets until it does.
    /// </summary>
    private async Task<EmailMessage> DressAsync(ReportSchedule schedule, ReportResultDto result, CancellationToken cancellationToken)
    {
        var plain = ReportPost.Build(schedule.Name, result, schedule.AttachFile);
        var template = await templates.ChosenAsync(schedule.EmailTemplateId, EmailTemplateKind.Report, cancellationToken);
        if (template is null)
        {
            return plain;
        }

        var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
        var (subject, html, text) = EmailRenderer.Render(template, ReportPost.Content(schedule.Name, result, business));
        return plain with { Subject = subject, Html = html, Text = text };
    }

    /// <summary>
    /// The schedule's own arguments, with the dates worked out afresh: "yesterday" has to mean the
    /// day before this run, not the day before it was set up.
    /// </summary>
    private async Task<Dictionary<string, string?>> ArgumentsAsync(ReportSchedule schedule, CancellationToken cancellationToken)
    {
        var arguments = schedule.Arguments is null
            ? []
            : JsonSerializer.Deserialize<Dictionary<string, string?>>(schedule.Arguments, Json) ?? [];

        if (schedule.DatePreset is { Length: > 0 } preset)
        {
            var today = await clock.TodayAsync(cancellationToken);
            var (from, to) = ReportParameterKinds.Preset(preset, today);
            if (from is { } start && to is { } end)
            {
                arguments["from"] = start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                arguments["to"] = end.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
        }

        return arguments;
    }

    private async Task<ReportDelivery> RecordAsync(
        ReportSchedule schedule,
        DateTime now,
        DeliveryResult result,
        int rows,
        IReadOnlyList<string> recipients,
        string? detail,
        bool isTest,
        CancellationToken cancellationToken)
    {
        var delivery = new ReportDelivery(
            schedule.Id,
            now,
            result,
            rows,
            JsonSerializer.Serialize(recipients, Json),
            detail,
            isTest);

        db.ReportDeliveries.Add(delivery);
        await db.SaveChangesAsync(cancellationToken);
        if (result is DeliveryResult.Failed or DeliveryResult.Refused)
        {
            logger.LogWarning("The schedule {Schedule} did not send: {Detail}", schedule.Name, detail);
        }

        return delivery;
    }

    /// <summary>
    /// Who one run goes to. A test goes to the one address somebody typed and nowhere else — a test
    /// that lands in the accountant's inbox is not a test.
    /// </summary>
    private sealed record Audience(
        IReadOnlyList<string> To,
        IReadOnlyList<string> Cc,
        IReadOnlyList<string> Bcc,
        bool SeparateCopies,
        bool IsTest)
    {
        /// <summary>Everyone it was addressed to, for the line the clinic reads afterwards.</summary>
        public IReadOnlyList<string> Everyone => [.. To, .. Cc, .. Bcc];

        public static Audience Of(ReportSchedule schedule, string? testAddress) =>
            testAddress is { Length: > 0 }
                ? new Audience([testAddress], [], [], false, true)
                : new Audience(
                    Read(schedule.Recipients),
                    Read(schedule.Cc),
                    Read(schedule.Bcc),
                    schedule.SeparateCopies,
                    false);

        private static IReadOnlyList<string> Read(string? json) =>
            json is null ? [] : JsonSerializer.Deserialize<List<string>>(json, Json) ?? [];
    }
}
