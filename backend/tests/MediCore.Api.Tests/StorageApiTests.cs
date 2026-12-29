using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Files;
using MediCore.Infrastructure.Platform;
using MediCore.Infrastructure.Tenancy;
using Npgsql;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// File storage over HTTP (docs/26): the portal's storage connectors — checked before they are saved,
/// their secrets kept encrypted — the default that new files go to, a clinic's files served at its own
/// address wherever they are kept, and a clinic's own bucket.
/// </summary>
public sealed class StorageApiTests(PlatformApiFactory factory) : IClassFixture<PlatformApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_connector_is_saved_only_once_a_file_written_to_its_bucket_reads_back_and_its_secret_never_comes_back()
    {
        using var owner = await factory.OwnerAsync();

        // A bucket that refuses is refused, with the words it refused with; nothing is saved.
        var refusedName = $"Refused {Tag()}";
        factory.Objects.RefusingBuckets["refusing-bucket"] = "The access key ID is not one the service knows.";
        var refused = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector(refusedName, "refusing-bucket"), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        refused["errors"]!["fields"]!["bucket"]!.ToJsonString().ShouldContain("The access key ID is not one the service knows.");
        (await ListAsync(owner)).ShouldNotContain(c => c!["name"]!.GetValue<string>() == refusedName);

        var name = $"Primary {Tag()}";
        var bucket = $"keeps-{Tag()}";
        var created = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector(name, bucket, keyId: "AKIAPRIMARY", secret: "connector-secret-1"), Ct)
            .OkAsync(HttpStatusCode.Created);
        created["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        created.ToJsonString().ShouldNotContain("connector-secret-1");
        created["lastTestOk"]!.GetValue<bool>().ShouldBeTrue();
        created["rootFolder"]!.GetValue<string>().ShouldBe("customers");
        var id = created["id"]!.GetValue<int>();
        (await PlatformScalarAsync<string>($"SELECT \"SecretProtected\" FROM platform.\"StorageConnectors\" WHERE \"Id\" = {id}")).ShouldNotContain("connector-secret");

        // The check wrote where a clinic's pictures would go, with the secret decrypted — and left nothing behind.
        factory.Objects.Puts.ShouldContain(key => key.StartsWith("customers/.medicore-check-", StringComparison.Ordinal) && key.EndsWith("/media/check.txt", StringComparison.Ordinal));
        factory.Objects.Objects.Values.ShouldNotContain(o => o.Bucket == bucket);
        factory.Objects.LastTarget!.Secret.ShouldBe("connector-secret-1");

        // Saved again with the secret left blank: kept. A different key ID cannot borrow it.
        var kept = await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{id}", StorageData.Connector(name, bucket, keyId: "AKIAPRIMARY", secret: null, rowVersion: created["rowVersion"]!.GetValue<string>()), Ct).OkAsync();
        kept["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        var tested = await owner.PostAsync($"/api/platform/storage/connectors/{id}/test", null, Ct).OkAsync();
        tested["ok"]!.GetValue<bool>().ShouldBeTrue(tested.ToJsonString());
        factory.Objects.LastTarget!.Secret.ShouldBe("connector-secret-1");
        (await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{id}", StorageData.Connector(name, bucket, keyId: "AKIAOTHER", secret: null, rowVersion: kept["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))["errors"]!["fields"]!["secret"].ShouldNotBeNull();

        // A name is used once.
        (await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector(name, $"other-{Tag()}"), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))["errors"]!["fields"]!["name"].ShouldNotBeNull();

        // What S3 would refuse is refused here first.
        async Task<string[]> RefusedAsync(object request) =>
            Fields(await owner.PostAsJsonAsync("/api/platform/storage/connectors", request, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError));
        (await RefusedAsync(StorageData.Connector($"Bad {Tag()}", "Not_A_Bucket"))).ShouldBe(["bucket"]);
        (await RefusedAsync(StorageData.Connector($"Bad {Tag()}", "files", rootFolder: ""))).ShouldBe(["rootFolder"]);
        (await RefusedAsync(StorageData.Connector($"Bad {Tag()}", "files", rootFolder: "customers/../backups"))).ShouldBe(["rootFolder"]);
        (await RefusedAsync(StorageData.Compatible($"Bad {Tag()}", "files", serviceUrl: null))).ShouldBe(["serviceUrl"]);
        (await RefusedAsync(StorageData.Compatible($"Bad {Tag()}", "files", serviceUrl: "https://minio.example.com/files"))).ShouldBe(["serviceUrl"]);
        (await RefusedAsync(StorageData.Compatible($"Bad {Tag()}", "files", keyId: null))).ShouldBe(["keyId"]);

        // MinIO: an address of its own, buckets named in the path, a folder written one way.
        var minio = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Compatible($"MinIO {Tag()}", $"files-{Tag()}", serviceUrl: "https://minio.example.com/", rootFolder: " /tenants/ "), Ct)
            .OkAsync(HttpStatusCode.Created);
        minio["serviceUrl"]!.GetValue<string>().ShouldBe("https://minio.example.com");
        minio["rootFolder"]!.GetValue<string>().ShouldBe("tenants");
        minio["forcePathStyle"]!.GetValue<bool>().ShouldBeTrue();
        factory.Objects.LastTarget!.Kind.ShouldBe(ObjectStorageKind.S3Compatible);
        factory.Objects.LastTarget!.ServiceUrl.ShouldBe("https://minio.example.com");

        // Keys that may write but not delete still keep files, and it is said so.
        factory.Objects.RefuseDeletes = true;
        try
        {
            var writeOnly = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector($"Write only {Tag()}", $"write-only-{Tag()}"), Ct).OkAsync(HttpStatusCode.Created);
            writeOnly["lastTestMessage"]!.GetValue<string>().ShouldContain("may not delete");
        }
        finally
        {
            factory.Objects.RefuseDeletes = false;
            factory.Objects.RefusingBuckets.Clear();
        }

        // Each change is in the portal's activity.
        (await owner.GetAsync("/api/platform/activity?action=StorageConnectorCreated", Ct).OkAsync())["items"]!.AsArray()
            .ShouldContain(e => e!["details"]!.ToJsonString().Contains(bucket));
    }

    [Fact]
    public async Task Another_default_takes_new_files_while_old_ones_are_read_where_they_were_written()
    {
        using var owner = await factory.OwnerAsync();
        var first = await StorageData.ConnectorAsync(owner, $"First {Tag()}", $"first-{Tag()}", makeDefault: true);
        var second = await StorageData.ConnectorAsync(owner, $"Second {Tag()}", $"second-{Tag()}");
        var list = await ListAsync(owner);
        list[0]!["id"]!.GetValue<int>().ShouldBe(first); // the default comes first
        list.Single(c => c!["id"]!.GetValue<int>() == second)!["isDefault"]!.GetValue<bool>().ShouldBeFalse();

        var (code, password, _) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);
        var oldImage = (await StorageData.PadPictureAsync(clinic)).Url;
        oldImage.ShouldStartWith($"/media/_c{first}/letterpads/");

        // Another default: new files go there, and the old one is still read from where it was written.
        (await owner.PostAsync($"/api/platform/storage/connectors/{second}/default", null, Ct).OkAsync())["isDefault"]!.GetValue<bool>().ShouldBeTrue();
        (await ListAsync(owner)).Single(c => c!["id"]!.GetValue<int>() == first)!["isDefault"]!.GetValue<bool>().ShouldBeFalse();
        var newImage = (await StorageData.PadPictureAsync(clinic)).Url;
        newImage.ShouldStartWith($"/media/_c{second}/letterpads/");
        (await factory.Client(code).GetAsync(oldImage, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await factory.Client(code).GetAsync(newImage, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Where a connector with files points is fixed; its name and keys are not.
        var firstNow = (await ListAsync(owner)).Single(c => c!["id"]!.GetValue<int>() == first)!;
        firstNow["clinics"]!.GetValue<int>().ShouldBe(1);
        firstNow["inUse"]!.GetValue<bool>().ShouldBeTrue();
        var firstName = firstNow["name"]!.GetValue<string>();
        var firstBucket = firstNow["bucket"]!.GetValue<string>();
        (await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{first}", StorageData.Connector(firstName, $"elsewhere-{Tag()}", rowVersion: firstNow["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError))["errors"]!["fields"]!["bucket"].ShouldNotBeNull();
        var renamed = await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{first}", StorageData.Connector($"{firstName} (old)", firstBucket, keyId: "AKIAROTATED", secret: "rotated-secret", rowVersion: firstNow["rowVersion"]!.GetValue<string>()), Ct).OkAsync();
        renamed["keyId"]!.GetValue<string>().ShouldBe("AKIAROTATED");
        await owner.DeleteAsync($"/api/platform/storage/connectors/{first}", Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InUse);

        // Switched off, it takes nothing new and keeps serving what it holds.
        (await owner.PostAsync($"/api/platform/storage/connectors/{first}/disable", null, Ct).OkAsync())["isEnabled"]!.GetValue<bool>().ShouldBeFalse();
        using (var served = await factory.Client(code).GetAsync(oldImage, Ct))
        {
            served.StatusCode.ShouldBe(HttpStatusCode.OK);
            factory.Objects.LastTarget!.KeyId.ShouldBe("AKIAROTATED");
        }

        (await owner.PostAsync($"/api/platform/storage/connectors/{first}/enable", null, Ct).OkAsync())["isEnabled"]!.GetValue<bool>().ShouldBeTrue();

        // The default is neither removed nor switched off; one no one uses can go.
        var spare = await StorageData.ConnectorAsync(owner, $"Spare {Tag()}", $"spare-{Tag()}", makeDefault: true);
        await owner.DeleteAsync($"/api/platform/storage/connectors/{spare}", Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);
        await owner.PostAsync($"/api/platform/storage/connectors/{spare}/disable", null, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);
        await owner.PostAsync($"/api/platform/storage/connectors/{second}/default", null, Ct).OkAsync();
        (await owner.DeleteAsync($"/api/platform/storage/connectors/{spare}", Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await ListAsync(owner)).ShouldNotContain(c => c!["id"]!.GetValue<int>() == spare);
    }

    [Fact]
    public async Task A_clinics_files_are_served_at_its_own_address_only_and_never_a_private_one()
    {
        using var owner = await factory.OwnerAsync();
        var bucket = $"media-{Tag()}";
        var connector = await StorageData.ConnectorAsync(owner, $"Media {Tag()}", bucket, makeDefault: true);
        var (a, passwordA, _) = await factory.NewClinicAsync();
        var (b, _, _) = await factory.NewClinicAsync();
        using var clinicA = await factory.ClinicAdminAsync(a, passwordA);

        var (pad, url) = await StorageData.PadPictureAsync(clinicA);
        url.ShouldStartWith($"/media/_c{connector}/letterpads/");
        var relative = url[$"/media/_c{connector}/".Length..];
        factory.Objects.Get(bucket, $"customers/{a}/media/{relative}").ShouldNotBeNull().Bytes.ShouldBe(StorageData.Png);

        using (var served = await factory.Client(a).GetAsync(url, Ct))
        {
            served.StatusCode.ShouldBe(HttpStatusCode.OK);
            served.Content.Headers.ContentType!.MediaType.ShouldBe("image/png");
            served.Headers.CacheControl!.ToString().ShouldContain("immutable");
            (await served.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(StorageData.Png);
        }

        using (var head = await factory.Client(a).SendAsync(new HttpRequestMessage(HttpMethod.Head, url), Ct))
        {
            head.StatusCode.ShouldBe(HttpStatusCode.OK);
            head.Content.Headers.ContentLength.ShouldBe(StorageData.Png.Length);
        }

        // The same address at another clinic, or at the portal, names nothing.
        (await factory.Client(b).GetAsync(url, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await factory.Client("admin").GetAsync(url, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // A clinical document is kept apart, and handed out only through the API.
        var pdf = "%PDF-1.4\n% a report kept in a bucket\n"u8.ToArray();
        var document = await StorageData.DocumentAsync(clinicA, pdf);
        var file = await StorageData.ClinicScalarAsync<string>(factory, a, $"SELECT \"FileReference\" FROM \"ClinicalDocuments\" WHERE \"Id\" = {document}");
        file.ShouldStartWith($"_c{connector}/documents/");
        var documentRelative = file[$"_c{connector}/".Length..];
        factory.Objects.Get(bucket, $"customers/{a}/private/{documentRelative}").ShouldNotBeNull();
        factory.Objects.Get(bucket, $"customers/{a}/media/{documentRelative}").ShouldBeNull();
        (await factory.Client(a).GetAsync($"/media/{file}", Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        using (var download = await clinicA.GetAsync(await StorageData.LinkAsync(clinicA, document), Ct))
        {
            download.StatusCode.ShouldBe(HttpStatusCode.OK);
            (await download.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(pdf);
        }

        // Addresses that name nothing find nothing.
        foreach (var nothing in new[]
                 {
                     "/media/_c0/letterpads/a.png", "/media/_c99999/letterpads/a.png", "/media/_s1/letterpads/a.png", "/media/letterpads/%2E%2E/%2E%2E/x.png",
                     $"/media/_c{connector}/letterpads/NOT-LOWER.png", "/media/", $"/media/_c{connector}/letterpads/{Guid.NewGuid():N}.png",
                 })
        {
            (await factory.Client(a).GetAsync(nothing, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound, nothing);
        }

        (await factory.Client(a).PostAsync(url, null, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // A bucket that refuses: the upload says so, and the letter pad keeps its picture.
        factory.Objects.RefusingBuckets[bucket] = $"The keys may not do this. They need s3:PutObject on arn:aws:s3:::{bucket}/customers/*.";
        try
        {
            using var image = new MultipartFormDataContent { { new ByteArrayContent(StorageData.Png) { Headers = { ContentType = new MediaTypeHeaderValue("image/png") } }, "file", "photo.png" } };
            var failed = await clinicA.PostAsync($"/api/letter-pads/pictures", image, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);
            failed.ToJsonString().ShouldContain("could not be stored");
        }
        finally
        {
            factory.Objects.RefusingBuckets.TryRemove(bucket, out _);
        }

        (await StorageData.PictureOfAsync(clinicA, pad)).ShouldBe(url);
    }

    [Fact]
    public async Task A_clinic_keeps_its_files_in_its_own_bucket_once_checked_and_stopping_loses_none()
    {
        using var owner = await factory.OwnerAsync();
        var platformBucket = $"platform-{Tag()}";
        var platform = await StorageData.ConnectorAsync(owner, $"Platform {Tag()}", platformBucket, makeDefault: true);
        var (code, password, _) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);

        var before = await clinic.GetAsync("/api/settings/storage", Ct).OkAsync();
        before["place"]!.GetValue<string>().ShouldBe("platform");
        before["platformLocation"]!.GetValue<string>().ShouldBe($"{platformBucket}/customers/{code}");
        before["own"].ShouldBeNull();

        // A bucket that refuses is refused before any file goes there, with why.
        factory.Objects.RefusingBuckets["clinic-refuses"] = "There is no bucket named clinic-refuses.";
        try
        {
            var refused = await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore("clinic-refuses"), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
            refused["errors"]!["fields"]!["bucket"]!.ToJsonString().ShouldContain("There is no bucket named clinic-refuses.");
        }
        finally
        {
            factory.Objects.RefusingBuckets.Clear();
        }

        (await clinic.GetAsync("/api/settings/storage", Ct).OkAsync())["place"]!.GetValue<string>().ShouldBe("platform");
        Fields(await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore("clinic-own", serviceUrl: null), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError)).ShouldBe(["serviceUrl"]);

        // Clinics share this server: their own storage is reached over https, at public addresses only (docs/26 §6).
        Fields(await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore("clinic-own", serviceUrl: "http://minio.clinic.test:9000"), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError)).ShouldBe(["serviceUrl"]);
        Fields(await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore("clinic-own", folder: "../elsewhere"), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError)).ShouldBe(["folder"]);

        // Checked, it is used: new files go there, under its folder, with its own keys.
        var ownBucket = $"clinic-own-{Tag()}";
        var saved = await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore(ownBucket, folder: "/pos/files/"), Ct).OkAsync();
        saved["place"]!.GetValue<string>().ShouldBe("own");
        saved.ToJsonString().ShouldNotContain("clinic-secret-value");
        var own = saved["own"]!;
        own["folder"]!.GetValue<string>().ShouldBe("pos/files");
        own["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        own["lastTestOk"]!.GetValue<bool>().ShouldBeTrue();
        var storeId = own["id"]!.GetValue<int>();
        (await StorageData.ClinicScalarAsync<string>(factory, code, $"SELECT \"SecretProtected\" FROM \"FileStores\" WHERE \"Id\" = {storeId}")).ShouldNotContain("clinic-secret");

        var (pad, url) = await StorageData.PadPictureAsync(clinic);
        url.ShouldStartWith($"/media/_s{storeId}/letterpads/");
        factory.Objects.Get(ownBucket, $"pos/files/media/{url[$"/media/_s{storeId}/".Length..]}").ShouldNotBeNull();
        factory.Objects.LastTarget!.ServiceUrl.ShouldBe("https://minio.clinic.test");
        factory.Objects.LastTarget!.PublicOnly.ShouldBeTrue();
        factory.Objects.LastTarget!.ForcePathStyle.ShouldBeTrue();
        factory.Objects.LastTarget!.Secret.ShouldBe("clinic-secret-value");
        (await factory.Client(code).GetAsync(url, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Where it points is fixed while files are in it; its keys are not.
        var withFiles = (await clinic.GetAsync("/api/settings/storage", Ct).OkAsync())["own"]!;
        withFiles["files"]!.GetValue<int>().ShouldBe(1);
        Fields(await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore($"another-{Tag()}", folder: "pos/files", rowVersion: withFiles["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError)).ShouldBe(["bucket"]);
        await clinic.PutAsJsonAsync("/api/settings/storage", StorageData.OwnStore(ownBucket, folder: "pos/files", keyId: "clinic-key-2", secret: "clinic-secret-2", rowVersion: withFiles["rowVersion"]!.GetValue<string>()), Ct).OkAsync();
        (await clinic.PostAsync("/api/settings/storage/test", null, Ct).OkAsync())["ok"]!.GetValue<bool>().ShouldBeTrue();
        factory.Objects.LastTarget!.Secret.ShouldBe("clinic-secret-2");

        // Stopping hands new files back to MediCore's storage; the ones in the clinic's bucket are still found.
        var stopped = await clinic.DeleteAsync("/api/settings/storage", Ct).OkAsync();
        stopped["place"]!.GetValue<string>().ShouldBe("platform");
        stopped["own"].ShouldBeNull();
        (await factory.Client(code).GetAsync(url, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        ((await StorageData.PadPictureAsync(clinic)).Url).ShouldStartWith($"/media/_c{platform}/letterpads/");
        await clinic.PostAsync("/api/settings/storage/test", null, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.InvalidState);
    }

    [Fact]
    public async Task Storage_connectors_are_the_portals_alone()
    {
        var (code, password, _) = await factory.NewClinicAsync();
        await factory.Client(code).GetAsync("/api/platform/storage/connectors", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        (await factory.Client("admin").GetAsync("/api/platform/storage/connectors", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        (await factory.Client("admin").PostAsync("/api/platform/storage/connectors/1/default", null, Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);

        // A clinic's storage is at the clinic's address, for someone signed in there.
        (await factory.Client(code).GetAsync("/api/settings/storage", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        using var clinic = await factory.ClinicAdminAsync(code, password);
        (await clinic.GetAsync("/api/settings/storage", Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_secret_saved_before_the_signing_key_changed_is_asked_for_again_not_failed_on()
    {
        using var owner = await factory.OwnerAsync();
        var name = $"Moved {Tag()}";
        var bucket = $"moved-{Tag()}";
        var created = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector(name, bucket, keyId: "AKIAMOVED", secret: "secret-before-the-move"), Ct)
            .OkAsync(HttpStatusCode.Created);
        var id = created["id"]!.GetValue<int>();

        // As after a move to a server with another signing key: the saved secret no longer decrypts.
        await PlatformExecAsync($"UPDATE platform.\"StorageConnectors\" SET \"SecretProtected\" = '{Convert.ToBase64String(new byte[40])}' WHERE \"Id\" = {id}");

        // Listed as having no secret, so the portal asks for one...
        var listed = (await ListAsync(owner)).Single(c => c!["id"]!.GetValue<int>() == id)!;
        listed["hasSecret"]!.GetValue<bool>().ShouldBeFalse();

        // ...and saved with the secret left blank: a question about the secret, not a server error.
        var blank = await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{id}", StorageData.Connector(name, bucket, keyId: "AKIAMOVED", secret: null, rowVersion: listed["rowVersion"]!.GetValue<string>()), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        blank["errors"]!["fields"]!["secret"]!.ToJsonString().ShouldContain("Enter it again");

        // The backups page still opens.
        (await owner.GetAsync("/api/platform/backups", Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Entered again, it is checked with the bucket and kept.
        var fixedNow = await owner.PutAsJsonAsync($"/api/platform/storage/connectors/{id}", StorageData.Connector(name, bucket, keyId: "AKIAMOVED", secret: "secret-after-the-move", rowVersion: listed["rowVersion"]!.GetValue<string>()), Ct).OkAsync();
        fixedNow["hasSecret"]!.GetValue<bool>().ShouldBeTrue();
        factory.Objects.LastTarget!.Secret.ShouldBe("secret-after-the-move");
    }

    private async Task<JsonArray> ListAsync(HttpClient owner) =>
        (await owner.GetAsync("/api/platform/storage/connectors", Ct).OkAsync()).AsArray();

    private async Task PlatformExecAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = factory.Prefix + "_platform" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(Ct);
    }

    private async Task<T> PlatformScalarAsync<T>(string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = factory.Prefix + "_platform" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        return (T)Convert.ChangeType((await command.ExecuteScalarAsync(Ct))!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
    }
}

/// <summary>
/// Before storage is set up, and as it is (docs/26 §4), in an estate of its own: files on this server,
/// the first connector becoming the default, the files moved to it, and backups following.
/// </summary>
public sealed class StorageFirstRunApiTests(FreshEstateFactory factory) : IClassFixture<FreshEstateFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Files_stay_on_this_server_until_storage_is_set_up_then_move_to_the_first_connector_and_backups_follow()
    {
        // A new estate backs up every eight hours, to the platform's own storage — and says none is set up yet.
        using var owner = await factory.OwnerAsync();
        var overview = await owner.GetAsync("/api/platform/backups", Ct).OkAsync();
        overview["settings"]!["enabled"]!.GetValue<bool>().ShouldBeTrue();
        overview["settings"]!["everyHours"]!.GetValue<int>().ShouldBe(8);
        overview["settings"]!["destinationId"].ShouldBeNull();
        overview["platformStorage"].ShouldBeNull();
        overview["problem"]!.GetValue<string>().ShouldContain("File storage");

        // Before: a clinic's picture, document and logo are kept on this server.
        var (code, password, _) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);
        var (pad, image) = await StorageData.PadPictureAsync(clinic);
        image.ShouldStartWith("/media/letterpads/");
        var imageFile = Path.Combine(factory.MediaRoot, code, image["/media/".Length..]);
        File.Exists(imageFile).ShouldBeTrue();

        var pdf = "%PDF-1.4\n% a report on the server\n"u8.ToArray();
        var document = await StorageData.DocumentAsync(clinic, pdf);
        var file = await StorageData.ClinicScalarAsync<string>(factory, code, $"SELECT \"FileReference\" FROM \"ClinicalDocuments\" WHERE \"Id\" = {document}");
        file.ShouldStartWith("documents/");

        using (var upload = new MultipartFormDataContent { { new ByteArrayContent(StorageData.Png) { Headers = { ContentType = new MediaTypeHeaderValue("image/png") } }, "file", "logo.png" } })
        {
            (await clinic.PostAsync("/api/settings/logo", upload, Ct).OkAsync())["logoPath"]!.GetValue<string>().ShouldStartWith("business/");
        }

        var storage = await clinic.GetAsync("/api/settings/storage", Ct).OkAsync();
        storage["place"]!.GetValue<string>().ShouldBe("server");
        storage["platformName"].ShouldBeNull();
        storage["filesOnServer"]!.GetValue<int>().ShouldBe(3);

        // A picture the database names but this server no longer has, a file left over long ago, and one just written.
        var lost = Id(await PatientAsync(clinic));
        var lostName = $"{Guid.NewGuid():N}.png";
        await StorageData.ClinicExecuteAsync(factory, code, $"UPDATE \"Patients\" SET \"PhotoPath\" = 'patients/{lostName}' WHERE \"Id\" = {lost}");
        var oldLeftover = Path.Combine(factory.MediaRoot, code, "letterpads", "left-over-long-ago.png");
        await File.WriteAllBytesAsync(oldLeftover, StorageData.Png, Ct);
        File.SetLastWriteTimeUtc(oldLeftover, DateTime.UtcNow.AddHours(-2));
        var newLeftover = Path.Combine(factory.MediaRoot, code, "letterpads", "being-written.png");
        await File.WriteAllBytesAsync(newLeftover, StorageData.Png, Ct);

        // The first connector: checked, then where new files go.
        var connector = await owner.PostAsJsonAsync("/api/platform/storage/connectors", StorageData.Connector("Medzivo storage", "medicore-prod"), Ct).OkAsync(HttpStatusCode.Created);
        connector["isDefault"]!.GetValue<bool>().ShouldBeTrue();
        var connectorId = connector["id"]!.GetValue<int>();

        overview = await owner.GetAsync("/api/platform/backups", Ct).OkAsync();
        overview["problem"].ShouldBeNull();
        overview["platformStorage"]!["name"]!.GetValue<string>().ShouldBe("Medzivo storage");
        overview["platformStorage"]!["bucket"]!.GetValue<string>().ShouldBe("medicore-prod");
        overview["platformStorage"]!["folder"]!.GetValue<string>().ShouldBe("backups");

        storage = await clinic.GetAsync("/api/settings/storage", Ct).OkAsync();
        storage["place"]!.GetValue<string>().ShouldBe("platform");
        storage["platformName"]!.GetValue<string>().ShouldBe("Medzivo storage");
        storage["platformLocation"]!.GetValue<string>().ShouldBe($"medicore-prod/customers/{code}");
        storage["filesOnServer"]!.GetValue<int>().ShouldBe(4);

        // New files go straight to the bucket, in the clinic's own folder.
        var (_, fresh) = await StorageData.PadPictureAsync(clinic);
        fresh.ShouldStartWith($"/media/_c{connectorId}/letterpads/");
        factory.Objects.Get("medicore-prod", $"customers/{code}/media/{fresh[$"/media/_c{connectorId}/".Length..]}").ShouldNotBeNull();

        // The move: each file copied, its column changed, and the copy here removed.
        var outcome = await StorageData.MoveFilesAsync(factory, code);
        outcome.ShouldBe(new FileMoveOutcome(Moved: 3, Missing: 1, Failed: 0, Left: 0));

        var moved = (await StorageData.PictureOfAsync(clinic, pad));
        moved.ShouldBe($"/media/_c{connectorId}/{image["/media/".Length..]}");
        factory.Objects.Get("medicore-prod", $"customers/{code}/media/{image["/media/".Length..]}").ShouldNotBeNull().Bytes.ShouldBe(StorageData.Png);
        File.Exists(imageFile).ShouldBeFalse();

        // The address handed out before the move still shows the picture, and so does the new one.
        foreach (var address in new[] { image, moved })
        {
            using var served = await factory.Client(code).GetAsync(address, Ct);
            served.StatusCode.ShouldBe(HttpStatusCode.OK, address);
            (await served.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(StorageData.Png);
        }

        // The file went to the private side of the clinic's folder, and the API still hands it out.
        (await StorageData.ClinicScalarAsync<string>(factory, code, $"SELECT \"FileReference\" FROM \"ClinicalDocuments\" WHERE \"Id\" = {document}")).ShouldBe($"_c{connectorId}/{file}");
        factory.Objects.Get("medicore-prod", $"customers/{code}/private/{file}").ShouldNotBeNull();
        using (var download = await clinic.GetAsync(await StorageData.LinkAsync(clinic, document), Ct))
        {
            download.StatusCode.ShouldBe(HttpStatusCode.OK);
            (await download.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(pdf);
        }

        var logo = (await clinic.GetAsync("/api/settings/business", Ct).OkAsync())["logoPath"]!.GetValue<string>();
        logo.ShouldStartWith($"_c{connectorId}/business/");
        (await factory.Client(code).GetAsync($"/media/{logo}", Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // The lost picture is named as kept in storage, where it is not either; the old leftover is gone, the new one kept.
        (await StorageData.ClinicScalarAsync<string>(factory, code, $"SELECT \"PhotoPath\" FROM \"Patients\" WHERE \"Id\" = {lost}")).ShouldBe($"_c{connectorId}/patients/{lostName}");
        File.Exists(oldLeftover).ShouldBeFalse();
        File.Exists(newLeftover).ShouldBeTrue();
        (await clinic.GetAsync("/api/settings/storage", Ct).OkAsync())["filesOnServer"]!.GetValue<int>().ShouldBe(0);

        // Nothing left to move: a second look does nothing.
        (await StorageData.MoveFilesAsync(factory, code)).ShouldBe(new FileMoveOutcome(0, 0, 0, 0));

        // Backups follow: to the platform's own bucket, under backups/ — the clinic's database alone, its files being in storage.
        File.Delete(newLeftover);
        var runId = (await owner.PostAsJsonAsync("/api/platform/backups", new { destinationId = (int?)null }, Ct).OkAsync(HttpStatusCode.Accepted))["id"]!.GetValue<long>();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Platform, null);
            await scope.ServiceProvider.GetRequiredService<MediCore.Infrastructure.Backups.BackupRunner>().TickAsync(Ct);
        }

        var run = await owner.GetAsync($"/api/platform/backups/runs/{runId}", Ct).OkAsync();
        run["status"]!.GetValue<string>().ShouldBe("succeeded", run.ToJsonString());
        var prefix = run["prefix"]!.GetValue<string>();
        prefix.ShouldStartWith("backups/");
        var paths = run["items"]!.AsArray().Select(i => i!["path"]!.GetValue<string>()).ToList();
        paths.ShouldContain($"{prefix}/clinics/{code}.dump");
        paths.ShouldNotContain($"{prefix}/clinics/{code}-files.zip");
        factory.Objects.Get("medicore-prod", $"{prefix}/clinics/{code}.dump").ShouldNotBeNull();
    }
}

/// <summary>What the storage tests share: requests as the portal and Settings send them, and the clinic's files as the job moves them.</summary>
internal static class StorageData
{
    public static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static object Connector(string name, string bucket, string rootFolder = "customers", string? keyId = "AKIAEXAMPLE", string? secret = "connector-secret-value", string? rowVersion = null) => new
    {
        name, kind = "awsS3", serviceUrl = (string?)null, region = "eu-west-2", bucket, rootFolder, forcePathStyle = false, keyId, secret, rowVersion,
    };

    public static object Compatible(string name, string bucket, string? serviceUrl = "https://minio.example.com", string rootFolder = "customers", string? keyId = "minio-key") => new
    {
        name, kind = "s3Compatible", serviceUrl, region = (string?)null, bucket, rootFolder, forcePathStyle = true, keyId, secret = "minio-secret-value", rowVersion = (string?)null,
    };

    public static object OwnStore(string bucket, string? serviceUrl = "https://minio.clinic.test", string folder = "pos", string keyId = "clinic-key", string? secret = "clinic-secret-value", string? rowVersion = null) => new
    {
        kind = "s3Compatible", serviceUrl, region = (string?)null, bucket, folder, forcePathStyle = true, keyId, secret, rowVersion,
    };

    /// <summary>A connector, made the default when asked; returns its id.</summary>
    public static async Task<int> ConnectorAsync(HttpClient owner, string name, string bucket, bool makeDefault = false)
    {
        var id = (await owner.PostAsJsonAsync("/api/platform/storage/connectors", Connector(name, bucket), Ct).OkAsync(HttpStatusCode.Created))["id"]!.GetValue<int>();
        if (makeDefault)
        {
            (await owner.PostAsync($"/api/platform/storage/connectors/{id}/default", null, Ct).OkAsync())["isDefault"]!.GetValue<bool>().ShouldBeTrue();
        }

        return id;
    }

    /// <summary>A letter pad with a picture on it; returns the pad and the picture's address.</summary>
    public static async Task<(int Pad, string Url)> PadPictureAsync(HttpClient clinic)
    {
        using var image = Upload(Png, "photo.png", "image/png");
        var reference = (await clinic.PostAsync("/api/letter-pads/pictures", image, Ct).OkAsync())["reference"]!.GetValue<string>();
        var pad = Id(await clinic.PostAsJsonAsync("/api/letter-pads", new
        {
            name = $"Pad {Tag()}", widthMm = 210, heightMm = 297,
            body = new { xMm = 15, yMm = 60, widthMm = 180, heightMm = 190, fontPt = 10, font = "sans" },
            elements = new[] { new { kind = "image", field = "picture", text = reference, xMm = 10, yMm = 10, widthMm = 20, heightMm = 20, fontPt = 10, bold = false, italic = false, align = "start", color = "#000000" } },
        }, Ct).OkAsync());
        return (pad, "/media/" + reference);
    }

    public static async Task<string> PictureOfAsync(HttpClient clinic, int pad) =>
        "/media/" + (await clinic.GetAsync($"/api/letter-pads/{pad}", Ct).OkAsync())["elements"]![0]!["text"]!.GetValue<string>();

    /// <summary>A report on a new patient's record; returns its id.</summary>
    public static async Task<int> DocumentAsync(HttpClient clinic, byte[] pdf)
    {
        var patient = Id(await PatientAsync(clinic));
        using var form = Upload(pdf, "report.pdf", "application/pdf", ("patientId", $"{patient}"), ("title", "Chest X-ray report"), ("type", "medicalReport"), ("access", "clinical"));
        return Id(await clinic.PostAsync("/api/documents", form, Ct).OkAsync());
    }

    public static async Task<string> LinkAsync(HttpClient clinic, int document) =>
        (await clinic.PostAsync($"/api/documents/{document}/link", null, Ct).OkAsync())["url"]!.GetValue<string>();

    /// <summary>One look of the move, for one clinic, as the job takes it.</summary>
    public static async Task<FileMoveOutcome> MoveFilesAsync(PlatformApiFactory factory, string code)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var platform = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var clinic = await platform.Clinics.AsNoTracking().Include(s => s.Plan).SingleAsync(s => s.Code == code, Ct);
        var settings = await platform.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(Ct) ?? new PlatformSettings("GBP", 14, 7, null);
        scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Clinic, ClinicService.ToTenant(clinic, clinic.Plan, settings));
        return await scope.ServiceProvider.GetRequiredService<LocalFileMover>().MoveAsync(200, Ct);
    }

    public static async Task<T> ClinicScalarAsync<T>(PlatformApiFactory factory, string code, string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = $"{factory.Prefix}_{code}" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        return (T)Convert.ChangeType((await command.ExecuteScalarAsync(Ct))!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
    }

    public static async Task ClinicExecuteAsync(PlatformApiFactory factory, string code, string sql)
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(factory.ServerConnection) { Database = $"{factory.Prefix}_{code}" }.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(Ct);
    }
}
