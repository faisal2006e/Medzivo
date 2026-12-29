using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;

namespace MediCore.Application.Tests;

/// <summary>
/// When a backup is due (docs/25 §3) — the same times every day, from the first — where a run's files
/// go, and what a run says when it did not all make it.
/// </summary>
public sealed class BackupScheduleTests
{
    private static readonly BackupSettings EveryEight = new(true, 8, "01:00", 2, 1);

    private static DateTime Utc(int day, int hour, int minute = 0) => new(2026, 9, day, hour, minute, 0, DateTimeKind.Utc);

    [Theory]
    [InlineData(16, 1, 30, 16, 1)] // just after the first run of the day
    [InlineData(16, 8, 59, 16, 1)] // before the next, the morning's is still the latest
    [InlineData(16, 9, 0, 16, 9)]
    [InlineData(16, 16, 59, 16, 9)]
    [InlineData(16, 17, 0, 16, 17)]
    [InlineData(17, 0, 59, 16, 17)] // past midnight, before the day's first: yesterday evening's
    public void The_latest_run_due_is_the_last_of_the_days_times_at_or_before_now(int day, int hour, int minute, int dueDay, int dueHour) =>
        BackupSchedule.LatestSlot(Utc(day, hour, minute), EveryEight).ShouldBe(Utc(dueDay, dueHour));

    [Fact]
    public void Every_eight_hours_from_one_in_the_morning_is_one_nine_and_five()
    {
        BackupSchedule.TimesUtc(EveryEight).ShouldBe(["01:00", "09:00", "17:00"]);
        BackupSchedule.NextSlot(Utc(16, 9, 1), EveryEight).ShouldBe(Utc(16, 17));
    }

    [Fact]
    public void Once_a_day_is_at_the_first_time_only()
    {
        var daily = new BackupSettings(true, 24, "02:30", 2, 1);
        BackupSchedule.TimesUtc(daily).ShouldBe(["02:30"]);
        BackupSchedule.LatestSlot(Utc(17, 2, 29), daily).ShouldBe(Utc(16, 2, 30));
    }

    [Fact]
    public void A_schedule_from_before_the_intervals_existed_falls_back_rather_than_drifting()
    {
        var broken = new BackupSettings(true, 5, "9pm", 2, 1);
        BackupSchedule.Every(broken).ShouldBe(TimeSpan.FromHours(8));
        BackupSchedule.FirstAt(broken).ShouldBe(TimeSpan.FromHours(1));
    }

    [Fact]
    public void A_run_is_filed_by_year_and_month_and_each_clinic_under_clinics()
    {
        var at = Utc(16, 1);
        var prefix = BackupSchedule.PrefixFor("/medicore-backups/", at, BackupTrigger.Schedule);
        prefix.ShouldBe("medicore-backups/2026/09/2026-09-16-0100Z");
        BackupSchedule.PrefixFor("medicore-backups", at, BackupTrigger.Manual).ShouldEndWith("2026-09-16-0100Z-manual");

        var run = BackupRun.Scheduled(at, at);
        BackupSchedule.PathFor(prefix, run.AddItem(BackupItemKind.PlatformDatabase, null, null, "MediCore_Platform")).ShouldBe($"{prefix}/platform.dump");
        BackupSchedule.PathFor(prefix, run.AddItem(BackupItemKind.ClinicDatabase, 7, "demo", "MediCore_Iis")).ShouldBe($"{prefix}/clinics/demo.dump");
        BackupSchedule.PathFor(prefix, run.AddItem(BackupItemKind.ClinicFiles, 7, "demo", null)).ShouldBe($"{prefix}/clinics/demo-files.zip");

        // A clinic may even be called "platform": its backup is in clinics/, so it cannot overwrite the platform's.
        BackupSchedule.PathFor(prefix, run.AddItem(BackupItemKind.ClinicDatabase, 8, "platform", "x")).ShouldBe($"{prefix}/clinics/platform.dump");
    }

    [Theory]
    [InlineData(null, "medicore-backups")]
    [InlineData("  /MediCore/Backups/ ", "MediCore/Backups")]
    [InlineData("backups", "backups")]
    [InlineData("../up", null)]
    [InlineData("two  spaces", null)]
    [InlineData("a/./b", null)]
    public void A_folder_is_written_one_way_and_one_that_climbs_out_is_refused(string? given, string? expected) =>
        BackupFolders.Normalise(given).ShouldBe(expected);

    [Fact]
    public void A_run_that_did_not_all_make_it_says_how_much_and_the_first_reason()
    {
        var run = BackupRun.Scheduled(Utc(16, 1), Utc(16, 1));
        run.AddItem(BackupItemKind.PlatformDatabase, null, null, "p").Succeed("p", "p", 10, "aa", Utc(16, 1));
        run.AddItem(BackupItemKind.ClinicDatabase, 1, "demo", "d").Fail("The destination was unreachable.", Utc(16, 1));
        run.AddItem(BackupItemKind.ClinicFiles, 1, "demo", null);

        run.Finish(Utc(16, 2));
        run.Status.ShouldBe(BackupRunStatus.Failed);
        run.Error.ShouldBe("2 of 3 not backed up. Clinic demo's database: The destination was unreachable.");
        run.TotalBytes.ShouldBe(10);
    }

    [Fact]
    public void A_changed_client_id_forgets_the_secret_and_the_account_it_connected()
    {
        var drive = new BackupDestination("Drive", BackupProvider.GoogleDrive, "medicore-backups", 30, Utc(16, 1));
        drive.Keys("client-1", "sealed-secret", keepSecret: false);
        drive.Connected("sealed-refresh", "a@example.com", Utc(16, 1));
        drive.IsReady.ShouldBeTrue();

        // A new secret for the same client keeps the account.
        drive.Keys("client-1", "sealed-secret-2", keepSecret: false);
        drive.IsReady.ShouldBeTrue();

        drive.Keys("client-2", "sealed-other", keepSecret: false);
        drive.IsReady.ShouldBeFalse();
        drive.Account.ShouldBeNull();
        drive.HasSecretFor("client-1").ShouldBeFalse();
    }
}
