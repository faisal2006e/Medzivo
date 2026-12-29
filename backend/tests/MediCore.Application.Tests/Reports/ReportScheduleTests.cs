using System.Text;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Reports.Schedules;
using MediCore.Domain.Reports;

namespace MediCore.Application.Tests.Reports;

/// <summary>
/// When a scheduled report is next due, and what arrives when it goes (docs/32 §6).
///
/// <para>
/// "Nine o'clock" is nine o'clock in the clinic, which is the whole difficulty: the answer is kept in
/// UTC, worked out in the clinic's zone, and has to survive the two days a year when a local clock
/// jumps. These are the cases that are wrong in every scheduler that stores local times.
/// </para>
/// </summary>
public sealed class ReportScheduleTests
{
    private static readonly TimeZoneInfo London = TimeZoneInfo.FindSystemTimeZoneById("Europe/London");
    private static readonly TimeZoneInfo Karachi = TimeZoneInfo.FindSystemTimeZoneById("Asia/Karachi");

    private static ReportSchedule Schedule(
        ReportCadence cadence,
        TimeOnly at,
        DayOfWeek day = DayOfWeek.Monday,
        int dayOfMonth = 1)
    {
        var schedule = new ReportSchedule("Nightly takings", "sales-daily", ownerUserId: 5, DateTime.UnixEpoch);
        schedule.Set("Nightly takings", "sales-daily", cadence, at, day, dayOfMonth, null, "yesterday", ReportAudience.To("[]"), null, true, true);
        return schedule;
    }

    [Fact]
    public void A_daily_schedule_is_next_due_at_its_time_in_the_clinics_own_zone()
    {
        var schedule = Schedule(ReportCadence.Daily, new TimeOnly(21, 0));

        // 10:00 UTC on a summer's day is 11:00 in London: tonight at nine is 20:00 UTC.
        ReportScheduleService.NextRun(schedule, new DateTime(2026, 6, 10, 10, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 6, 10, 20, 0, 0, DateTimeKind.Utc));

        // After tonight's, it is tomorrow's.
        ReportScheduleService.NextRun(schedule, new DateTime(2026, 6, 10, 20, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 6, 11, 20, 0, 0, DateTimeKind.Utc));

        // The same schedule in a clinic that does not change its clocks.
        ReportScheduleService.NextRun(schedule, new DateTime(2026, 6, 10, 10, 0, 0, DateTimeKind.Utc), Karachi)
            .ShouldBe(new DateTime(2026, 6, 10, 16, 0, 0, DateTimeKind.Utc));
    }

    [Fact]
    public void A_weekly_schedule_waits_for_its_day()
    {
        var monday = Schedule(ReportCadence.Weekly, new TimeOnly(8, 30), DayOfWeek.Monday);

        // Wednesday 10 June 2026 → the following Monday.
        ReportScheduleService.NextRun(monday, new DateTime(2026, 6, 10, 9, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 6, 15, 7, 30, 0, DateTimeKind.Utc));

        // On the day, before the time: today.
        ReportScheduleService.NextRun(monday, new DateTime(2026, 6, 15, 6, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 6, 15, 7, 30, 0, DateTimeKind.Utc));

        // On the day, after it: next week.
        ReportScheduleService.NextRun(monday, new DateTime(2026, 6, 15, 7, 30, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 6, 22, 7, 30, 0, DateTimeKind.Utc));
    }

    [Fact]
    public void A_monthly_schedule_lands_on_its_day_in_every_month()
    {
        var first = Schedule(ReportCadence.Monthly, new TimeOnly(6, 0), dayOfMonth: 1);

        ReportScheduleService.NextRun(first, new DateTime(2026, 1, 15, 12, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 2, 1, 6, 0, 0, DateTimeKind.Utc));

        // February is short; the 28th is the latest day a month is sure to have.
        var last = Schedule(ReportCadence.Monthly, new TimeOnly(6, 0), dayOfMonth: 28);
        ReportScheduleService.NextRun(last, new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc), London)
            .ShouldBe(new DateTime(2026, 2, 28, 6, 0, 0, DateTimeKind.Utc));
    }

    [Fact]
    public void An_hour_that_does_not_exist_is_not_a_time_to_send_at()
    {
        // The clocks go forward in London at 01:00 on 29 March 2026: 01:30 never happens.
        var schedule = Schedule(ReportCadence.Daily, new TimeOnly(1, 30));
        var next = ReportScheduleService.NextRun(schedule, new DateTime(2026, 3, 28, 12, 0, 0, DateTimeKind.Utc), London);

        // It goes at the next hour that does exist, rather than being skipped for the day.
        next.ShouldBe(new DateTime(2026, 3, 29, 1, 30, 0, DateTimeKind.Utc));
        TimeZoneInfo.ConvertTimeFromUtc(next, London).ShouldBe(new DateTime(2026, 3, 29, 2, 30, 0));
    }

    [Fact]
    public void What_arrives_is_the_report_itself_with_the_rows_attached()
    {
        var message = ReportPost.Build("Nightly takings", Result(), attachFile: true);

        message.Subject.ShouldBe("Sales by day — 2026-06-01 to 2026-06-07");
        // The figures and the rows are in the message: a clinic manager reads it without opening anything.
        message.Html.ShouldContain("Net sales");
        message.Html.ShouldContain("Monday");
        message.Html.ShouldContain("1234.50");
        message.Text.ShouldContain("Monday");
        message.Html.ShouldContain("Sent by the schedule “Nightly takings”");

        // The file is plain numbers, which is what a spreadsheet can add up.
        var file = message.Attachments!.Single();
        file.FileName.ShouldBe("Sales-by-day-2026-06-08.csv");
        file.ContentType.ShouldBe("text/csv");
        var csv = Encoding.UTF8.GetString(file.Content);
        csv.ShouldContain("\"Day\",\"Net sales\"");
        csv.ShouldContain("\"Monday\",\"1234.50\"");
        // The footer total, over the whole result.
        csv.TrimEnd().ShouldEndWith(",\"2469.00\"");
    }

    [Fact]
    public void A_report_with_no_rows_says_so_rather_than_arriving_empty()
    {
        var message = ReportPost.Build("Nightly takings", Result(rows: false), attachFile: false);

        message.Html.ShouldContain("Nothing to report");
        message.Text.ShouldContain("Nothing to report");
        message.Attachments.ShouldBeNull();
    }

    [Fact]
    public void Each_recipient_gets_their_own_copy_rather_than_a_list_of_everyone()
    {
        var message = ReportPost.Build("Nightly takings", Result(), attachFile: false);

        message.To.ShouldBe(string.Empty);
        message.To("a@example.com").To.ShouldBe("a@example.com");
        message.To("b@example.com").To.ShouldBe("b@example.com");
        // Addressing it again changes nothing else about it.
        message.To("b@example.com").Html.ShouldBe(message.Html);
    }

    private static ReportResultDto Result(bool rows = true) => new(
        new ReportDescriptorDto("sales-daily", "Sales by day", "sales", "", "chart", [], []),
        [
            new ReportColumn("day", "Day"),
            new ReportColumn("net", "Net sales", ReportColumnTypes.Money, Total: true),
        ],
        rows
            ?
            [
                new Dictionary<string, object?> { ["day"] = "Monday", ["net"] = "1234.50" },
                new Dictionary<string, object?> { ["day"] = "Tuesday", ["net"] = "1234.50" },
            ]
            : [],
        [new ReportFigure("net", "Net sales", "2469.00")],
        new Dictionary<string, object?> { ["net"] = "2469.00" },
        null,
        new DateTime(2026, 6, 8, 5, 0, 0, DateTimeKind.Utc),
        "sara",
        rows ? 2 : 0,
        false,
        new Dictionary<string, string?> { ["from"] = "2026-06-01", ["to"] = "2026-06-07" });
}
