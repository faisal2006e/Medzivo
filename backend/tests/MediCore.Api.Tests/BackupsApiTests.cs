using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Common;
using MediCore.Infrastructure.Backups;
using MediCore.Infrastructure.Tenancy;
using Npgsql;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.Api.Tests;

/// <summary>
/// Backups of the estate (docs/25) over HTTP: the platform's own storage by default, destinations and
/// their secrets, the schedule, "Back up now", what a run holds, retrying only what failed, one run per
/// slot however many nodes look, retention, connecting an account, and downloading a file.
/// </summary>
[Collection(BackupsCollection.Name)]
public sealed class BackupsApiTests(BackupsApiFactory factory)
{
    /// <summary>The bucket of the platform's own storage in these tests.</summary>
    private const string StorageBucket = "medicore-backups-test";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task With_no_destination_chosen_backups_go_to_the_platforms_own_storage_and_a_drifting_schedule_is_refused()
    {
        using var owner = await factory.OwnerAsync();
        var storage = await StorageAsync(owner);
        var overview = await owner.GetAsync("/api/platform/backups", Ct).OkAsync();
        overview["everyHoursOptions"]!.AsArray().Select(h => h!.GetValue<int>()).ShouldBe([1, 2, 3, 4, 6, 8, 12, 24]);
        overview["platformStorage"]!["connectorId"]!.GetValue<int>().ShouldBe(storage);
        overview["platformStorage"]!["bucket"]!.GetValue<string>().ShouldBe(StorageBucket);
        overview["platformStorage"]!["folder"]!.GetValue<string>().ShouldBe("backups");

        // Switched on without choosing a destination: nothing stands in the way.
        var on = await owner.PutAsJsonAsync("/api/platform/backups/settings", new
        {
            enabled = true, everyHours = 8, firstAtUtc = "01:00", keepLocalRuns = 2, destinationId = (int?)null, rowVersion = overview["settings"]!["rowVersion"]?.GetValue<string>(),
        }, Ct).OkAsync();
        on["settings"]!["enabled"]!.GetValue<bool>().ShouldBeTrue();
        on["problem"].ShouldBeNull();
        on["nextAt"].ShouldNotBeNull();

        // A schedule that would drift from one day to the next is refused.
        var drifting = await owner.PutAsJsonAsync("/api/platform/backups/settings", new { enabled = false, everyHours = 5, firstAtUtc = "25:00", keepLocalRuns = 2, destinationId = (int?)null, rowVersion = (string?)null }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        drifting["errors"]!["fields"]!.AsObject().Select(f => f.Key).ShouldBe(["everyHours", "firstAtUtc"], ignoreOrder: true);

        await ChooseAsync(owner, null, enabled: false);
    }

    [Fact]
    public async Task A_destination_is_a_storage_connectors_bucket_or_an_account_whose_secret_stays_encrypted()
    {
        using var owner = await factory.OwnerAsync();
        var storage = await StorageAsync(owner);

        // A bucket destination names a connector: the keys are the connector's, and none of them shows here.
        var bucket = await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"Bucket {Tag()}", storage, folder: "estate/copies"), Ct).OkAsync(HttpStatusCode.Created);
        bucket["provider"]!.GetValue<string>().ShouldBe("storageConnector");
        bucket["connectorId"]!.GetValue<int>().ShouldBe(storage);
        bucket["bucket"]!.GetValue<string>().ShouldBe(StorageBucket);
        bucket["folder"]!.GetValue<string>().ShouldBe("estate/copies");
        bucket["hasSecret"]!.GetValue<bool>().ShouldBeFalse();
        bucket["ready"]!.GetValue<bool>().ShouldBeTrue();

        // Without a connector, or with one that is not there, it is refused.
        (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"None {Tag()}", null), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))
            ["errors"]!["fields"]!["connectorId"].ShouldNotBeNull();
        (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"Gone {Tag()}", 999999), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))
            ["errors"]!["fields"]!["connectorId"].ShouldNotBeNull();

        // An account's OAuth client secret is kept encrypted, and never sent back.
        var name = $"Drive {Tag()}";
        var drive = await owner.PostAsJsonAsync("/api/platform/backups/destinations", Drive(name), Ct).OkAsync(HttpStatusCode.Created);
        drive["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        drive.ToJsonString().ShouldNotContain("client-secret-value");
        var id = drive["id"]!.GetValue<int>();
        (await ScalarAsync<string>($"SELECT \"SecretProtected\" FROM platform.\"BackupDestinations\" WHERE \"Id\" = {id}")).ShouldNotContain("client-secret");

        // Saved again with the secret left blank: kept. A different client ID cannot borrow it.
        var kept = await owner.PutAsJsonAsync($"/api/platform/backups/destinations/{id}", Drive(name, secret: null, rowVersion: drive["rowVersion"]!.GetValue<string>()), Ct).OkAsync();
        kept["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        (await owner.PutAsJsonAsync($"/api/platform/backups/destinations/{id}", Drive(name, keyId: "another-client.apps.googleusercontent.com", secret: null, rowVersion: kept["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))["errors"]!["fields"]!["secret"].ShouldNotBeNull();

        // A destination keeps its kind.
        await owner.PutAsJsonAsync($"/api/platform/backups/destinations/{id}", Bucket(name, storage, rowVersion: kept["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
    }

    [Fact]
    public async Task Back_up_now_backs_up_the_platform_and_every_open_clinics_database_and_the_files_a_clinic_still_keeps_on_the_server_once()
    {
        factory.Objects.Reset();
        var (first, _, _) = await factory.NewClinicAsync();
        var (second, _, _) = await factory.NewClinicAsync();
        await File.WriteAllTextAsync(ClinicMedia(first, "products/tea.png"), "a picture of tea", Ct);

        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, "backups/estate");
        await ChooseAsync(owner, destination, enabled: false);

        // Something kept in the backup folder by hand is not the server's to tidy away.
        var byHand = Directory.CreateDirectory(Path.Combine(factory.BackupFolder, "0-kept-by-hand")).FullName;

        var asked = await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = (int?)null }, Ct).OkAsync(HttpStatusCode.Accepted);
        var runId = asked["id"]!.GetValue<long>();

        // A second click while it waits is the same backup.
        (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = (int?)null }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>().ShouldBe(runId);

        await TickAsync();
        Directory.Exists(byHand).ShouldBeTrue();

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("succeeded", run.ToJsonString());
        run["trigger"]!.GetValue<string>().ShouldBe("manual");
        run["requestedBy"]!.GetValue<string>().ShouldBe("Test Owner");
        var prefix = run["prefix"]!.GetValue<string>();
        prefix.ShouldStartWith("backups/estate/");
        prefix.ShouldEndWith("Z-manual");

        var items = run["items"]!.AsArray();
        var paths = items.Select(i => i!["path"]!.GetValue<string>()).ToList();
        paths.ShouldContain($"{prefix}/platform.dump");
        paths.ShouldContain($"{prefix}/clinics/{first}.dump");
        paths.ShouldContain($"{prefix}/clinics/{first}-files.zip");
        paths.ShouldContain($"{prefix}/clinics/{second}.dump");

        // A clinic with no files on this server has only its database backed up: its files live in storage.
        paths.ShouldNotContain($"{prefix}/clinics/{second}-files.zip");

        // Each file once, into the connector's bucket, and each checksum is of what the bucket holds.
        factory.Objects.Puts.Count(p => p.StartsWith(prefix, StringComparison.Ordinal)).ShouldBe(items.Count);
        foreach (var item in items)
        {
            var stored = factory.Objects.Get(StorageBucket, item!["path"]!.GetValue<string>()).ShouldNotBeNull();
            item["sha256"]!.GetValue<string>().ShouldBe(Convert.ToHexStringLower(SHA256.HashData(stored.Bytes)));
            stored.Metadata["sha256"].ShouldBe(item["sha256"]!.GetValue<string>());
            item["sizeBytes"]!.GetValue<long>().ShouldBe(stored.Bytes.LongLength);
        }

        // The clinic's files are in its zip, under media/.
        using var zip = new System.IO.Compression.ZipArchive(new MemoryStream(factory.Objects.Bytes($"{prefix}/clinics/{first}-files.zip")));
        zip.Entries.Select(e => e.FullName).ShouldContain("media/products/tea.png");

        // The run is written down in the activity log, by whom.
        (await owner.GetAsync("/api/platform/activity?action=BackupRequested", Ct).OkAsync())["items"]!.AsArray().ShouldNotBeEmpty();
    }

    [Fact]
    public async Task Without_a_destination_a_backup_goes_under_backups_in_the_platforms_own_bucket_and_downloads_from_there()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var storage = await StorageAsync(owner);
        await ChooseAsync(owner, null, enabled: false);

        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = (int?)null }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("succeeded", run.ToJsonString());
        run["destinationId"].ShouldBeNull();
        run["provider"]!.GetValue<string>().ShouldBe("storageConnector");
        var connectorName = (await owner.GetAsync("/api/platform/storage/connectors", Ct).OkAsync()).AsArray().Single(c => c!["id"]!.GetValue<int>() == storage)!["name"]!.GetValue<string>();
        run["destinationName"]!.GetValue<string>().ShouldBe(connectorName);
        var prefix = run["prefix"]!.GetValue<string>();
        prefix.ShouldStartWith("backups/");
        factory.Objects.Get(StorageBucket, $"{prefix}/platform.dump").ShouldNotBeNull();

        // Downloaded from the bucket it went to.
        var item = run["items"]!.AsArray().First(i => i!["kind"]!.GetValue<string>() == "platformDatabase")!;
        var link = await owner.PostAsync($"/api/platform/backups/items/{item["id"]!.GetValue<long>()}/download", null, Ct).OkAsync();
        using var anonymous = factory.Client("admin");
        var file = await anonymous.GetAsync(link["url"]!.GetValue<string>(), Ct);
        file.StatusCode.ShouldBe(HttpStatusCode.OK);
        (await file.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(factory.Objects.Bytes($"{prefix}/platform.dump"));
    }

    [Fact]
    public async Task A_destination_on_a_switched_off_connector_takes_no_new_backups_but_its_old_ones_still_download()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        await StorageAsync(owner);
        var archive = (await owner.PostAsJsonAsync("/api/platform/storage/connectors", Connector($"Archive {Tag()}", "medicore-archive-test"), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();
        var destination = (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"Archive {Tag()}", archive, folder: $"archive-{Tag()}"), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();

        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();
        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("succeeded", run.ToJsonString());
        var itemId = run["items"]!.AsArray().First(i => i!["kind"]!.GetValue<string>() == "platformDatabase")!["id"]!.GetValue<long>();

        // Switched off, it takes nothing new — and says so before anything is queued.
        (await owner.PostAsync($"/api/platform/storage/connectors/{archive}/disable", null, Ct).OkAsync())["isEnabled"]!.GetValue<bool>().ShouldBeFalse();
        (await owner.GetAsync("/api/platform/backups", Ct).OkAsync())["destinations"]!.AsArray().Single(d => d!["id"]!.GetValue<int>() == destination)!["ready"]!.GetValue<bool>().ShouldBeFalse();
        await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);

        // What it holds still downloads.
        var link = await owner.PostAsync($"/api/platform/backups/items/{itemId}/download", null, Ct).OkAsync();
        using var anonymous = factory.Client("admin");
        (await anonymous.GetAsync(link["url"]!.GetValue<string>(), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Backups were written there, so it cannot be removed.
        await owner.DeleteAsync($"/api/platform/storage/connectors/{archive}", Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InUse);
    }

    [Fact]
    public async Task A_scheduled_backup_that_fails_part_way_tries_again_with_only_what_failed()
    {
        factory.Objects.Reset();
        var (clinic, _, _) = await factory.NewClinicAsync();
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"retry-{Tag()}");

        // Every hour, so the latest slot is at most an hour old — at a minute no other test's slot uses.
        await ChooseAsync(owner, destination, enabled: true, everyHours: 1, firstAtUtc: "00:17");
        factory.Objects.FailKeyContaining = $"clinics/{clinic}.dump";
        factory.Objects.FailuresLeft = 1;

        await TickAsync();
        var overview = await owner.GetAsync("/api/platform/backups", Ct).OkAsync();
        var run = overview["runs"]!.AsArray().First(r => r!["trigger"]!.GetValue<string>() == "schedule" && r["destinationId"]?.GetValue<int>() == destination)!;
        run["status"]!.GetValue<string>().ShouldBe("failed");
        run["attempts"]!.GetValue<int>().ShouldBe(1);
        run["error"]!.GetValue<string>().ShouldContain($"Clinic {clinic}'s database");
        var runId = run["id"]!.GetValue<long>();
        var firstUploads = factory.Objects.Puts.Count;

        // Not before the pause is over.
        await TickAsync();
        factory.Objects.Puts.Count.ShouldBe(firstUploads);

        // Fifteen minutes later: the failed item alone goes again.
        await ExecuteAsync($"UPDATE platform.\"BackupRuns\" SET \"FinishedAt\" = now() - interval '20 minutes' WHERE \"Id\" = {runId}");
        await TickAsync();

        var retried = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        retried["status"]!.GetValue<string>().ShouldBe("succeeded", retried.ToJsonString());
        retried["attempts"]!.GetValue<int>().ShouldBe(2);
        factory.Objects.Puts.Skip(firstUploads).ShouldBe([$"{retried["prefix"]!.GetValue<string>()}/clinics/{clinic}.dump"]);

        await ChooseAsync(owner, destination, enabled: false);
    }

    [Fact]
    public async Task One_run_for_a_slot_however_many_servers_look_at_once()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"race-{Tag()}");

        // A slot a minute or two ago, never at the minute the retry test's hourly slots use.
        var at = DateTime.UtcNow.AddMinutes(-2);
        if (at.Minute == 17)
        {
            at = at.AddMinutes(-1);
        }

        await ChooseAsync(owner, destination, enabled: true, everyHours: 24, firstAtUtc: at.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture));

        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => TickAsync()));

        var slot = await ScalarAsync<int>($"SELECT COUNT(*) FROM platform.\"BackupRuns\" WHERE \"Trigger\" = 0 AND \"DestinationId\" = {destination}");
        slot.ShouldBe(1);
        factory.Objects.Puts.GroupBy(p => p).ShouldAllBe(g => g.Count() == 1);
        await ChooseAsync(owner, destination, enabled: false);
    }

    [Fact]
    public async Task A_run_left_running_by_a_stopped_server_is_given_up_with_why()
    {
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"stale-{Tag()}");
        var id = await ScalarAsync<long>(
            $"INSERT INTO platform.\"BackupRuns\" (\"Trigger\", \"Status\", \"Attempts\", \"CreatedAt\", \"StartedAt\", \"LastProgressAt\", \"DestinationId\", \"TotalBytes\", \"RequestedBy\") " +
            $"VALUES (1, 1, 1, now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours', {destination}, 0, 1) RETURNING \"Id\"");

        await TickAsync();

        var run = await owner.GetAsync($"/api/platform/backups/runs/{id}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("failed");
        run["error"]!.GetValue<string>().ShouldContain("Stopped part-way");
    }

    [Fact]
    public async Task Old_backups_are_deleted_where_asked_but_never_the_newest_good_one()
    {
        factory.GoogleDrive.Reset();
        using var owner = await factory.OwnerAsync();
        var drive = await DriveAsync(owner, deleteAfterDays: 30);

        // Two good runs, finished long ago.
        foreach (var _ in new[] { 1, 2 })
        {
            await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = drive }, Ct).OkAsync(HttpStatusCode.Accepted);
            await TickAsync();
        }

        await ExecuteAsync($"UPDATE platform.\"BackupRuns\" SET \"FinishedAt\" = now() - interval '40 days' WHERE \"DestinationId\" = {drive}");
        var before = factory.GoogleDrive.Files.Count;

        // A third run succeeds; the older of the two old ones goes, the newest good one is not the third's to delete.
        await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = drive }, Ct).OkAsync(HttpStatusCode.Accepted);
        await TickAsync();

        var runs = (await owner.GetAsync("/api/platform/backups", Ct).OkAsync())["runs"]!.AsArray()
            .Where(r => r!["destinationId"]?.GetValue<int>() == drive).ToList();
        runs.Count(r => r!["removedAt"] is not null).ShouldBe(2);
        runs.Count(r => r!["removedAt"] is null).ShouldBe(1);
        factory.GoogleDrive.Deleted.ShouldNotBeEmpty();
        factory.GoogleDrive.Files.Count.ShouldBeLessThan(before + runs[0]!["items"]!.AsArray().Count);
    }

    [Fact]
    public async Task Connecting_a_Google_Drive_is_proved_by_a_state_that_works_once()
    {
        using var owner = await factory.OwnerAsync();
        var created = await owner.PostAsJsonAsync("/api/platform/backups/destinations", Drive($"Drive {Tag()}"), Ct).OkAsync(HttpStatusCode.Created);
        var id = created["id"]!.GetValue<int>();
        created["ready"]!.GetValue<bool>().ShouldBeFalse();

        var connect = await owner.PostAsync($"/api/platform/backups/destinations/{id}/connect", null, Ct).OkAsync();
        var authorize = new Uri(connect["authorizeUrl"]!.GetValue<string>());
        var query = System.Web.HttpUtility.ParseQueryString(authorize.Query);
        query["redirect_uri"].ShouldBe($"https://admin.{PlatformApiFactory.Domain}/api/platform/backups/oauth/callback");
        var state = query["state"]!;
        state.ShouldStartWith($"{id}.");

        // Google sends the operator back: no session, only the state.
        using var anonymous = factory.Client("admin");
        var back = await anonymous.GetAsync($"/api/platform/backups/oauth/callback?code=approved&state={Uri.EscapeDataString(state)}", Ct);
        back.StatusCode.ShouldBe(HttpStatusCode.Redirect);
        back.Headers.Location!.ToString().ShouldBe($"/backups?connected={id}");

        var connected = (await owner.GetAsync("/api/platform/backups", Ct).OkAsync())["destinations"]!.AsArray().Single(d => d!["id"]!.GetValue<int>() == id)!;
        connected["ready"]!.GetValue<bool>().ShouldBeTrue();
        connected["account"]!.GetValue<string>().ShouldBe("backups@clinic.example");

        // The same state again, or one made up, connects nothing — and says so with a code, never words
        // a link could choose.
        var replay = await anonymous.GetAsync($"/api/platform/backups/oauth/callback?code=approved&state={Uri.EscapeDataString(state)}", Ct);
        replay.Headers.Location!.ToString().ShouldBe("/backups?connectError=used");
        var forged = await anonymous.GetAsync($"/api/platform/backups/oauth/callback?code=approved&state={id}.not-the-state&error=Call+0800+now", Ct);
        forged.Headers.Location!.ToString().ShouldBe("/backups?connectError=used");
        var garbled = await anonymous.GetAsync("/api/platform/backups/oauth/callback?error=Call+0800+now", Ct);
        garbled.Headers.Location!.ToString().ShouldBe("/backups?connectError=invalid");

        // Refused at Google: a code for the portal, and the provider's own words in Activity for whoever started it.
        var again = new Uri((await owner.PostAsync($"/api/platform/backups/destinations/{id}/connect", null, Ct).OkAsync())["authorizeUrl"]!.GetValue<string>());
        var secondState = System.Web.HttpUtility.ParseQueryString(again.Query)["state"]!;
        var denied = await anonymous.GetAsync($"/api/platform/backups/oauth/callback?error=access_denied&state={Uri.EscapeDataString(secondState)}", Ct);
        denied.Headers.Location!.ToString().ShouldBe($"/backups?connectError=denied&destination={id}");

        var third = new Uri((await owner.PostAsync($"/api/platform/backups/destinations/{id}/connect", null, Ct).OkAsync())["authorizeUrl"]!.GetValue<string>());
        var thirdState = System.Web.HttpUtility.ParseQueryString(third.Query)["state"]!;
        var failed = await anonymous.GetAsync($"/api/platform/backups/oauth/callback?error=unauthorized_client&error_description=AADSTS700016+not+found&state={Uri.EscapeDataString(thirdState)}", Ct);
        failed.Headers.Location!.ToString().ShouldBe($"/backups?connectError=incomplete&destination={id}");

        var failures = (await owner.GetAsync("/api/platform/activity?action=BackupDestinationConnectFailed", Ct).OkAsync())["items"]!.AsArray();
        var reasons = failures.Select(f => f!["details"]!["reason"]!.GetValue<string>()).ToList();
        reasons.ShouldContain("Access was not granted.");
        reasons.ShouldContain(r => r.Contains("AADSTS700016"));
        failures.ShouldAllBe(f => f!["user"]!.GetValue<string>() != "system");

        // A failed sign-in leaves the account that was connected as it was.
        var still = (await owner.GetAsync("/api/platform/backups", Ct).OkAsync())["destinations"]!.AsArray().Single(d => d!["id"]!.GetValue<int>() == id)!;
        still["ready"]!.GetValue<bool>().ShouldBeTrue();

        // A sign-in is for an account, never for a connector's bucket.
        var storage = await StorageAsync(owner);
        var bucket = (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"Bucket {Tag()}", storage), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();
        await owner.PostAsync($"/api/platform/backups/destinations/{bucket}/connect", null, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);
    }

    [Fact]
    public async Task A_download_link_streams_one_file_for_a_few_minutes_and_who_asked_is_kept()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"download-{Tag()}");
        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();
        var item = (await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync())["items"]!.AsArray().First(i => i!["kind"]!.GetValue<string>() == "platformDatabase")!;

        var recorded = await DownloadsRecordedAsync(owner);
        var link = await owner.PostAsync($"/api/platform/backups/items/{item["id"]!.GetValue<long>()}/download", null, Ct).OkAsync();
        link["expiresInSeconds"]!.GetValue<int>().ShouldBe(300);
        link["fileName"]!.GetValue<string>().ShouldEndWith("Z-platform.dump");
        (await DownloadsRecordedAsync(owner)).ShouldBe(recorded);

        // The link works without the portal's session — it is sealed to that file.
        using var anonymous = factory.Client("admin");
        var file = await anonymous.GetAsync(link["url"]!.GetValue<string>(), Ct);
        file.StatusCode.ShouldBe(HttpStatusCode.OK);
        file.Content.Headers.ContentDisposition!.DispositionType.ShouldBe("attachment");
        file.Headers.CacheControl!.NoStore.ShouldBeTrue();
        (await file.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(factory.Objects.Bytes(item["path"]!.GetValue<string>()));

        // Each use is recorded, as whoever asked for the link.
        (await DownloadsRecordedAsync(owner)).ShouldBe(recorded + 1);
        (await owner.GetAsync("/api/platform/activity?action=BackupDownloaded", Ct).OkAsync())["items"]!.AsArray()[0]!["user"]!.GetValue<string>().ShouldBe(PlatformApiFactory.OwnerEmail);

        // Altered, it opens nothing.
        var url = link["url"]!.GetValue<string>();
        (await anonymous.GetAsync(url[..^4] + (url[^4..] == "AAAA" ? "BBBB" : "AAAA"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task No_saved_secret_passes_for_a_download_link_nor_does_a_link_for_someone_who_cannot_sign_in()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"links-{Tag()}");
        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();
        var itemId = (await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync())["items"]!.AsArray()
            .First(i => i!["kind"]!.GetValue<string>() == "platformDatabase")!["id"]!.GetValue<long>();
        var ownerId = await ScalarAsync<int>($"SELECT \"Id\" FROM platform.\"Users\" WHERE \"Email\" = '{PlatformApiFactory.OwnerEmail}'");
        var forever = DateTime.MaxValue.Ticks;
        var secrets = factory.Services.GetRequiredService<IBackupSecrets>();
        using var anonymous = factory.Client("admin");
        Task<HttpResponseMessage> OpenAsync(string sealedValue) =>
            anonymous.GetAsync($"/api/platform/backups/download/{Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(sealedValue)).TrimEnd('=').Replace('+', '-').Replace('/', '_')}", Ct);

        // Sealed as a link, these words open the file...
        (await OpenAsync(secrets.SealLink($"download|{itemId}|{ownerId}|{forever}"))).StatusCode.ShouldBe(HttpStatusCode.OK);

        // ...sealed as a secret — what anyone may save for a destination, and read back from a copy of
        // the database — they open nothing.
        (await OpenAsync(secrets.Protect($"download|{itemId}|{ownerId}|{forever}"))).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // Nor does a link for someone who is not a platform user who may sign in.
        (await OpenAsync(secrets.SealLink($"download|{itemId}|0|{forever}"))).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await OpenAsync(secrets.SealLink($"download|{itemId}|2147483000|{forever}"))).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_request_that_times_out_fails_its_file_and_the_run_goes_on_with_the_rest()
    {
        factory.Objects.Reset();
        var (clinic, _, _) = await factory.NewClinicAsync();
        await File.WriteAllTextAsync(ClinicMedia(clinic, "products/tea.png"), "a picture of tea", Ct);
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"timeout-{Tag()}");
        factory.Objects.FailKeyContaining = $"clinics/{clinic}.dump";
        factory.Objects.FailuresLeft = 1;
        factory.Objects.FailByTimingOut = true;

        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("failed", run.ToJsonString());
        var items = run["items"]!.AsArray();
        var timedOut = items.Single(i => i!["clinicCode"]?.GetValue<string>() == clinic && i["kind"]!.GetValue<string>() == "clinicDatabase")!;
        timedOut["error"]!.GetValue<string>().ShouldBe("The destination did not answer in time.");
        items.Single(i => i!["clinicCode"]?.GetValue<string>() == clinic && i["kind"]!.GetValue<string>() == "clinicFiles")!["status"]!.GetValue<string>().ShouldBe("succeeded");
    }

    [Fact]
    public async Task A_refresh_token_the_account_rotates_during_a_backup_is_kept_though_the_destination_was_saved_meanwhile()
    {
        factory.GoogleDrive.Reset();
        using var owner = await factory.OwnerAsync();
        var drive = await DriveAsync(owner, deleteAfterDays: 0);
        var rotated = false;
        factory.GoogleDrive.OnUpload = async (target, _) =>
        {
            if (rotated)
            {
                return;
            }

            rotated = true;
            target.RefreshTokenRotated?.Invoke("refresh-rotated-by-the-account");

            // Someone saves the destination in the portal while the backup runs.
            await ExecuteAsync($"UPDATE platform.\"BackupDestinations\" SET \"Name\" = \"Name\" || ' (edited)' WHERE \"Id\" = {drive}");
        };

        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = drive }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await TickAsync();
        factory.GoogleDrive.OnUpload = null;

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("succeeded", run.ToJsonString());
        (await owner.PostAsync($"/api/platform/backups/destinations/{drive}/test", null, Ct).OkAsync())["ok"]!.GetValue<bool>().ShouldBeTrue();
        factory.GoogleDrive.LastTarget!.RefreshToken.ShouldBe("refresh-rotated-by-the-account");
    }

    [Fact]
    public async Task Back_up_now_goes_where_it_was_asked_though_the_schedule_changes_before_it_starts()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var asked = await DestinationAsync(owner, $"asked-{Tag()}");
        var later = await DestinationAsync(owner, $"later-{Tag()}");
        await ChooseAsync(owner, asked, enabled: false);
        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = (int?)null }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();

        // Before the job looks, the schedule is pointed somewhere else.
        await ChooseAsync(owner, later, enabled: false);
        await TickAsync();

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["destinationId"]!.GetValue<int>().ShouldBe(asked);
        run["prefix"]!.GetValue<string>().ShouldStartWith("asked-");
    }

    [Fact]
    public async Task A_server_whose_run_was_given_up_while_it_worked_lets_go_without_writing_over_it()
    {
        factory.Objects.Reset();
        using var owner = await factory.OwnerAsync();
        var destination = await DestinationAsync(owner, $"lease-{Tag()}");
        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = destination }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        var givenUp = false;
        factory.Objects.OnPut = async (_, _) =>
        {
            if (givenUp)
            {
                return;
            }

            givenUp = true;

            // Another server decided this one had stopped, and gave the run up.
            await ExecuteAsync($"UPDATE platform.\"BackupRuns\" SET \"Status\" = 3, \"FinishedAt\" = now(), \"Error\" = 'Given up by another server' WHERE \"Id\" = {runId}");
        };
        await TickAsync();
        factory.Objects.OnPut = null;

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("failed");
        run["error"]!.GetValue<string>().ShouldBe("Given up by another server");

        // It stopped after the file it was sending when it found out.
        factory.Objects.Puts.Count(p => p.StartsWith(run["prefix"]!.GetValue<string>(), StringComparison.Ordinal)).ShouldBe(1);
    }

    [Fact]
    public async Task Backups_are_the_portals_alone()
    {
        var (clinic, _, _) = await factory.NewClinicAsync();
        await factory.Client(clinic).GetAsync("/api/platform/backups", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        (await factory.Client("admin").GetAsync("/api/platform/backups", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        (await factory.Client("admin").PostAsync("/api/platform/backups/destinations/1/test", null, Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private static string Tag() => Guid.NewGuid().ToString("N")[..8];

    private static object Connector(string name, string bucket) => new
    {
        name, kind = "awsS3", serviceUrl = (string?)null, region = "eu-west-2", bucket, rootFolder = "customers", forcePathStyle = false,
        keyId = "AKIAEXAMPLE", secret = "connector-secret-value", rowVersion = (string?)null,
    };

    private static object Bucket(string name, int? connectorId, string folder = "backups", string? rowVersion = null) => new
    {
        name, provider = "storageConnector", folder, deleteAfterDays = 0, connectorId, keyId = (string?)null, secret = (string?)null, rowVersion,
    };

    private static object Drive(string name, int deleteAfterDays = 0, string keyId = "client-id.apps.googleusercontent.com", string? secret = "client-secret-value", string? rowVersion = null) => new
    {
        name, provider = "googleDrive", folder = "medicore-backups", deleteAfterDays, connectorId = (int?)null, keyId, secret, rowVersion,
    };

    /// <summary>The platform's own storage: the default connector, set up the first time a test needs it.</summary>
    private async Task<int> StorageAsync(HttpClient owner)
    {
        var connectors = (await owner.GetAsync("/api/platform/storage/connectors", Ct).OkAsync()).AsArray();
        if (connectors.FirstOrDefault(c => c!["isDefault"]!.GetValue<bool>()) is { } existing)
        {
            return existing["id"]!.GetValue<int>();
        }

        var created = await owner.PostAsJsonAsync("/api/platform/storage/connectors", Connector($"Medzivo storage {Tag()}", StorageBucket), Ct).OkAsync(HttpStatusCode.Created);
        created["isDefault"]!.GetValue<bool>().ShouldBeTrue();
        return created["id"]!.GetValue<int>();
    }

    private async Task<int> DestinationAsync(HttpClient owner, string folder) =>
        (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Bucket($"Bucket {Tag()}", await StorageAsync(owner), folder: folder), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();

    private async Task<int> DriveAsync(HttpClient owner, int deleteAfterDays)
    {
        var id = (await owner.PostAsJsonAsync("/api/platform/backups/destinations", Drive($"Drive {Tag()}", deleteAfterDays), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();
        var connect = await owner.PostAsync($"/api/platform/backups/destinations/{id}/connect", null, Ct).OkAsync();
        var state = System.Web.HttpUtility.ParseQueryString(new Uri(connect["authorizeUrl"]!.GetValue<string>()).Query)["state"]!;
        using var anonymous = factory.Client("admin");
        (await anonymous.GetAsync($"/api/platform/backups/oauth/callback?code=approved&state={Uri.EscapeDataString(state)}", Ct)).StatusCode.ShouldBe(HttpStatusCode.Redirect);
        return id;
    }

    private async Task ChooseAsync(HttpClient owner, int? destination, bool enabled, int everyHours = 8, string firstAtUtc = "01:00")
    {
        var current = await owner.GetAsync("/api/platform/backups", Ct).OkAsync();
        await owner.PutAsJsonAsync("/api/platform/backups/settings", new
        {
            enabled, everyHours, firstAtUtc, keepLocalRuns = 1, destinationId = destination, rowVersion = current["settings"]!["rowVersion"]?.GetValue<string>(),
        }, Ct).OkAsync();
    }

    private async Task<int> DownloadsRecordedAsync(HttpClient owner) =>
        (await owner.GetAsync("/api/platform/activity?action=BackupDownloaded", Ct).OkAsync())["total"]!.GetValue<int>();

    /// <summary>One look of the backup job, as a node takes it.</summary>
    private async Task TickAsync()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Platform, null);
        await scope.ServiceProvider.GetRequiredService<BackupRunner>().TickAsync(Ct);
    }

    private string ClinicMedia(string code, string relative)
    {
        var path = Path.Combine(factory.MediaRoot, code, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return path;
    }

    private async Task<T> ScalarAsync<T>(string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = factory.Prefix + "_platform" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        return (T)Convert.ChangeType((await command.ExecuteScalarAsync(Ct))!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
    }

    private async Task ExecuteAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = factory.Prefix + "_platform" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(Ct);
    }
}

/// <summary>The backup tests share one estate and one set of destinations, so they take turns.</summary>
[CollectionDefinition(Name)]
public sealed class BackupsCollection : ICollectionFixture<BackupsApiFactory>
{
    public const string Name = "Backups";
}
