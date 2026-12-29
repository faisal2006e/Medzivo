using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Email;
using MediCore.Application.Features.Reports.Schedules;
using MediCore.Domain.Email;
using MediCore.Domain.Platform;
using MediCore.Domain.Reports;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.IntegrationTests;

/// <summary>
/// Reports that send themselves (docs/32 §6), against a real database.
///
/// <para>
/// What is proved here is what happens when things are <b>not</b> right: no mailbox, an owner who
/// has been switched off, a report that no longer exists. A scheduler that only works when
/// everything is in place is a scheduler that silently stops.
/// </para>
/// </summary>
public sealed class ReportScheduleRunnerTests(TestDatabase database)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static SaveReportScheduleRequest Request(
        string name,
        string reportId = "consultations-daily",
        IReadOnlyList<string>? recipients = null,
        IReadOnlyList<string>? cc = null,
        IReadOnlyList<string>? bcc = null,
        bool separateCopies = false,
        int? emailTemplateId = null) => new(
        Name: name,
        ReportId: reportId,
        Cadence: ReportCadence.Daily,
        TimeOfDay: new TimeOnly(21, 0),
        DayOfWeek: DayOfWeek.Monday,
        DayOfMonth: 1,
        Arguments: null,
        DatePreset: "yesterday",
        Recipients: recipients ?? ["owner@example.com"],
        AttachFile: true,
        IsActive: true,
        RowVersion: null,
        Cc: cc,
        Bcc: bcc,
        SeparateCopies: separateCopies,
        EmailTemplateId: emailTemplateId);

    /// <summary>A schedule, made by the seeded Super Admin, already due.</summary>
    private async Task<int> DueScheduleAsync(string name, string reportId = "consultations-daily")
    {
        await using var scope = database.Scope();
        var admin = await scope.Db().Users.AsNoTracking().OrderBy(user => user.Id).FirstAsync(Ct);
        scope.Get<TestCurrentUser>().UserId = admin.Id;
        scope.Get<TestCurrentUser>().Permissions = TestCurrentUser.SuperAdmin;

        var schedule = await scope.Get<ReportScheduleService>().CreateAsync(Request(name, reportId), Ct);
        var row = await scope.Db().ReportSchedules.FirstAsync(one => one.Id == schedule.Id, Ct);
        row.Due(DateTime.UtcNow.AddMinutes(-1));
        await scope.Db().SaveChangesAsync(Ct);
        return schedule.Id;
    }

    private async Task<(ScheduleTick Tick, ReportDelivery? Delivery, ReportSchedule Schedule)> RunAsync(int scheduleId)
    {
        await using var scope = database.Scope();
        var tick = await scope.Get<ReportScheduleRunner>().TickAsync(Ct);
        var delivery = await scope.Db().ReportDeliveries.AsNoTracking()
            .Where(one => one.ScheduleId == scheduleId)
            .OrderByDescending(one => one.RunAtUtc)
            .FirstOrDefaultAsync(Ct);
        var schedule = await scope.Db().ReportSchedules.AsNoTracking().FirstAsync(one => one.Id == scheduleId, Ct);
        return (tick, delivery, schedule);
    }

    [Fact]
    public async Task A_due_schedule_runs_its_report_and_says_why_nothing_was_sent_without_a_mailbox()
    {
        var id = await DueScheduleAsync("Nightly activity");
        var (tick, delivery, schedule) = await RunAsync(id);

        tick.Ran.ShouldBeGreaterThanOrEqualTo(1);
        delivery.ShouldNotBeNull();
        // The clinic has no mailbox, so the report ran and the delivery says so rather than pretending.
        delivery.Result.ShouldBe(DeliveryResult.Failed);
        delivery.Detail!.ShouldContain("no mailbox");

        // And the run was claimed: it is due again tomorrow, not in a minute.
        schedule.NextRunUtc.ShouldBeGreaterThan(DateTime.UtcNow);
        schedule.LastRunUtc.ShouldNotBeNull();
    }

    [Fact]
    public async Task A_schedule_whose_owner_can_no_longer_sign_in_sends_nothing()
    {
        var id = await DueScheduleAsync("Owned by somebody who left");

        await using (var scope = database.Scope())
        {
            var schedule = await scope.Db().ReportSchedules.AsNoTracking().FirstAsync(one => one.Id == id, Ct);
            var owner = await scope.Db().Users.FirstAsync(user => user.Id == schedule.OwnerUserId, Ct);
            owner.Deactivate();
            await scope.Db().SaveChangesAsync(Ct);
        }

        try
        {
            var (_, delivery, _) = await RunAsync(id);
            delivery.ShouldNotBeNull();
            delivery.Result.ShouldBe(DeliveryResult.Refused);
            delivery.Detail!.ShouldContain("can no longer sign in");
        }
        finally
        {
            await using var scope = database.Scope();
            var schedule = await scope.Db().ReportSchedules.AsNoTracking().FirstAsync(one => one.Id == id, Ct);
            var owner = await scope.Db().Users.FirstAsync(user => user.Id == schedule.OwnerUserId, Ct);
            owner.Activate();
            await scope.Db().SaveChangesAsync(Ct);
        }
    }

    [Fact]
    public async Task A_schedule_for_a_report_that_is_gone_says_so_instead_of_throwing()
    {
        // Saved when the report existed; the catalogue has no such id now.
        var id = await DueScheduleAsync("A report that went away");
        await using (var scope = database.Scope())
        {
            var schedule = await scope.Db().ReportSchedules.FirstAsync(one => one.Id == id, Ct);
            schedule.Set(
                "A report that went away",
                "custom-999999",
                ReportCadence.Daily,
                new TimeOnly(21, 0),
                DayOfWeek.Monday,
                1,
                null,
                "yesterday",
                ReportAudience.To("[\"owner@example.com\"]"),
                null,
                true,
                true);
            schedule.Due(DateTime.UtcNow.AddMinutes(-1));
            await scope.Db().SaveChangesAsync(Ct);
        }

        var (_, delivery, _) = await RunAsync(id);
        delivery.ShouldNotBeNull();
        delivery.Result.ShouldBe(DeliveryResult.Refused);
        delivery.Detail!.ShouldContain("gone");
    }

    [Fact]
    public async Task A_schedule_that_is_not_due_is_left_alone()
    {
        await using var scope = database.Scope();
        var admin = await scope.Db().Users.AsNoTracking().OrderBy(user => user.Id).FirstAsync(Ct);
        scope.Get<TestCurrentUser>().UserId = admin.Id;
        scope.Get<TestCurrentUser>().Permissions = TestCurrentUser.SuperAdmin;
        var schedule = await scope.Get<ReportScheduleService>().CreateAsync(Request("Tomorrow's"), Ct);

        var before = await scope.Db().ReportDeliveries.CountAsync(one => one.ScheduleId == schedule.Id, Ct);
        await scope.Get<ReportScheduleRunner>().TickAsync(Ct);
        var after = await scope.Db().ReportDeliveries.CountAsync(one => one.ScheduleId == schedule.Id, Ct);

        after.ShouldBe(before);
    }

    /* ── Who it goes to, and in what (docs/32 §6, docs/33) ──────────────── */

    /// <summary>Takes whatever it is handed and keeps it, so the test can read the headers.</summary>
    private sealed class Recorder : IEmailSender
    {
        public List<EmailMessage> Sent { get; } = [];

        public Task<EmailResult> SendAsync(MailAccount account, EmailMessage message, CancellationToken cancellationToken = default)
        {
            Sent.Add(message);
            return Task.FromResult(new EmailResult(true, "The test harness took it."));
        }
    }

    /// <summary>A runner that hands its post to <paramref name="recorder"/> instead of a mail server.</summary>
    private static ReportScheduleRunner Runner(AsyncServiceScope scope, Recorder recorder) =>
        ActivatorUtilities.CreateInstance<ReportScheduleRunner>(scope.ServiceProvider, recorder);

    /// <summary>
    /// A mailbox the runner will send through — or none at all, which is how every other test in
    /// here expects to find the clinic, so it is always put back.
    /// </summary>
    private static async Task MailboxAsync(AsyncServiceScope scope, bool on)
    {
        var mailbox = await scope.Db().ClinicMailboxes.OrderBy(box => box.Id).FirstOrDefaultAsync(Ct);
        if (!on)
        {
            if (mailbox is not null)
            {
                scope.Db().ClinicMailboxes.Remove(mailbox);
                await scope.Db().SaveChangesAsync(Ct);
            }

            return;
        }

        var now = DateTime.UtcNow;
        if (mailbox is null)
        {
            mailbox = new ClinicMailbox(now);
            scope.Db().ClinicMailboxes.Add(mailbox);
        }

        mailbox.Set("smtp.test.local", 25, MailSecurity.None, null, null, "Greenfield Clinic", "clinic@example.com", now);
        mailbox.Checked(true, "The test harness took it.", now);
        mailbox.Enable(now);
        await scope.Db().SaveChangesAsync(Ct);
    }

    private async Task<int> ScheduleAsync(AsyncServiceScope scope, SaveReportScheduleRequest request)
    {
        var admin = await scope.Db().Users.AsNoTracking().OrderBy(user => user.Id).FirstAsync(Ct);
        scope.Get<TestCurrentUser>().UserId = admin.Id;
        scope.Get<TestCurrentUser>().Permissions = TestCurrentUser.SuperAdmin;
        var schedule = await scope.Get<ReportScheduleService>().CreateAsync(request, Ct);
        return schedule.Id;
    }

    private static async Task<int> TemplateAsync(AsyncServiceScope scope, string name, string subject, bool makeDefault)
    {
        var templates = scope.Get<EmailTemplateService>();
        var template = await templates.CreateAsync(
            new SaveEmailTemplateRequest(
                ScopeExtensions.Unique(name),
                EmailTemplateKind.Report,
                new EmailTemplateBody
                {
                    Subject = subject,
                    Blocks = [new EmailBlock { Kind = "text", Text = "The figures are below." }],
                }),
            Ct);

        if (makeDefault)
        {
            await templates.MakeDefaultAsync(template.Id, Ct);
        }

        return template.Id;
    }

    [Fact]
    public async Task One_message_to_everybody_carries_the_cc_and_the_bcc()
    {
        await using var scope = database.Scope();
        await MailboxAsync(scope, on: true);
        try
        {
            var id = await ScheduleAsync(scope, Request(
                "Everybody at once",
                recipients: ["owner@example.com", "manager@example.com"],
                cc: ["accounts@example.com"],
                bcc: ["audit@example.com"]));

            var recorder = new Recorder();
            var delivery = await Runner(scope, recorder).RunNowAsync(id, new RunReportScheduleRequest(), Ct);

            // One message, so that the people on it can see each other and reply to everybody.
            recorder.Sent.Count.ShouldBe(1);
            recorder.Sent[0].To.ShouldBe("owner@example.com, manager@example.com");
            recorder.Sent[0].Cc.ShouldBe(["accounts@example.com"]);
            recorder.Sent[0].Bcc.ShouldBe(["audit@example.com"]);

            // The line the clinic reads afterwards names everyone it was addressed to.
            delivery.Recipients.ShouldBe(["owner@example.com", "manager@example.com", "accounts@example.com", "audit@example.com"]);
            delivery.IsTest.ShouldBeFalse();
        }
        finally
        {
            await MailboxAsync(scope, on: false);
        }
    }

    [Fact]
    public async Task A_copy_each_tells_nobody_who_else_is_on_the_list()
    {
        await using var scope = database.Scope();
        await MailboxAsync(scope, on: true);
        try
        {
            var id = await ScheduleAsync(scope, Request(
                "A copy each",
                recipients: ["owner@example.com", "manager@example.com"],
                separateCopies: true));

            var recorder = new Recorder();
            await Runner(scope, recorder).RunNowAsync(id, new RunReportScheduleRequest(), Ct);

            recorder.Sent.Count.ShouldBe(2);
            recorder.Sent.Select(message => message.To).ShouldBe(["owner@example.com", "manager@example.com"]);
            recorder.Sent.ShouldAllBe(message => message.Cc == null && message.Bcc == null);
        }
        finally
        {
            await MailboxAsync(scope, on: false);
        }
    }

    [Fact]
    public async Task A_test_goes_only_where_it_was_asked_to_and_leaves_the_clock_alone()
    {
        await using var scope = database.Scope();
        await MailboxAsync(scope, on: true);
        try
        {
            var id = await ScheduleAsync(scope, Request("Before I trust it", recipients: ["accounts@example.com"]));
            var before = await scope.Db().ReportSchedules.AsNoTracking().Where(one => one.Id == id).Select(one => one.NextRunUtc).FirstAsync(Ct);

            var recorder = new Recorder();
            var delivery = await Runner(scope, recorder).RunNowAsync(id, new RunReportScheduleRequest(Test: true, To: "me@example.com"), Ct);

            // Not to the accountant: a test that lands in somebody else's inbox is not a test.
            recorder.Sent.Count.ShouldBe(1);
            recorder.Sent[0].To.ShouldBe("me@example.com");
            recorder.Sent[0].Subject.ShouldStartWith("[Test] ");
            delivery.IsTest.ShouldBeTrue();
            delivery.Recipients.ShouldBe(["me@example.com"]);

            // And the real evening's post is still due when it was.
            var after = await scope.Db().ReportSchedules.AsNoTracking().Where(one => one.Id == id).Select(one => one.NextRunUtc).FirstAsync(Ct);
            after.ShouldBe(before);
        }
        finally
        {
            await MailboxAsync(scope, on: false);
        }
    }

    [Fact]
    public async Task A_schedule_sends_in_the_email_it_was_given_rather_than_the_clinics_default()
    {
        await using var scope = database.Scope();
        await MailboxAsync(scope, on: true);
        try
        {
            await TemplateAsync(scope, "Everyday", "Default design — {{report.name}}", makeDefault: true);
            var chosen = await TemplateAsync(scope, "ForTheBoard", "Chosen design — {{report.name}}", makeDefault: false);
            var id = await ScheduleAsync(scope, Request("In its own clothes", emailTemplateId: chosen));

            var recorder = new Recorder();
            await Runner(scope, recorder).RunNowAsync(id, new RunReportScheduleRequest(), Ct);

            recorder.Sent[0].Subject.ShouldStartWith("Chosen design —");
        }
        finally
        {
            await MailboxAsync(scope, on: false);
        }
    }

    [Fact]
    public async Task An_email_design_that_was_switched_off_falls_back_instead_of_going_quiet()
    {
        await using var scope = database.Scope();
        await MailboxAsync(scope, on: true);
        try
        {
            await TemplateAsync(scope, "Everyday", "Default design — {{report.name}}", makeDefault: true);
            var chosen = await TemplateAsync(scope, "Retired", "Chosen design — {{report.name}}", makeDefault: false);
            var id = await ScheduleAsync(scope, Request("Pointing at a design that went", emailTemplateId: chosen));

            // Somebody deletes the design the schedule was pointing at.
            await scope.Get<EmailTemplateService>().DeleteAsync(chosen, Ct);

            var recorder = new Recorder();
            await Runner(scope, recorder).RunNowAsync(id, new RunReportScheduleRequest(), Ct);

            // The report still goes, in the clinic's default design.
            recorder.Sent.Count.ShouldBe(1);
            recorder.Sent[0].Subject.ShouldStartWith("Default design —");
        }
        finally
        {
            await MailboxAsync(scope, on: false);
        }
    }

    [Fact]
    public async Task A_mailbox_is_not_switched_on_until_a_test_has_arrived()
    {
        await using var scope = database.Scope();
        var mail = scope.Get<ClinicMailService>();

        await mail.SaveAsync(new SaveClinicMailboxRequest("smtp.example.com", 587, Domain.Platform.MailSecurity.StartTls, "clinic", "secret", "Greenfield", "clinic@example.com"), Ct);
        var saved = await mail.GetAsync(Ct);
        saved.HasPassword.ShouldBeTrue();
        saved.IsComplete.ShouldBeTrue();
        saved.IsEnabled.ShouldBeFalse();

        // Nothing has been proved to work, so it cannot be switched on.
        await Should.ThrowAsync<Domain.Common.BusinessRuleException>(() => mail.SetEnabledAsync(true, Ct));

        // And a clinic with no usable mailbox hands the runner nothing to send through.
        (await mail.AccountAsync(Ct)).ShouldBeNull();
    }
}
