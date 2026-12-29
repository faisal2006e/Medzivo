using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Backups;

namespace MediCore.IntegrationTests;

/// <summary>
/// How MediCore talks to Google Drive and OneDrive (docs/25 §5), against small emulators of each:
/// uploads in chunks that resume after a dropped connection, the checksums, OneDrive's pre-authorised
/// session URL, refresh tokens that rotate, and permission that has been withdrawn.
/// </summary>
public sealed class BackupDestinationProtocolTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "medicore-protocol-tests", Guid.NewGuid().ToString("N"));

    public BackupDestinationProtocolTests() => Directory.CreateDirectory(_folder);

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Google_Drive_makes_the_folders_resumes_a_dropped_chunk_and_checks_its_own_SHA_256()
    {
        var drive = new FakeGoogleDrive { FailChunkOnce = 2 };
        var client = new GoogleDriveBackupDestination(new Factory(drive), TimeProvider.System);
        var (file, sha) = await FileAsync(20 * 1024 * 1024 + 123); // three chunks of 8 MiB, the last short

        var stored = await client.UploadAsync(Target(BackupProvider.GoogleDrive), "medicore-backups/2026/09/2026-09-16-0100Z/clinics/demo.bak", file, sha, Ct);

        stored.SizeBytes.ShouldBe(new FileInfo(file).Length);
        drive.Files[stored.RemoteId].ShouldBe(await File.ReadAllBytesAsync(file, Ct));
        drive.FolderNames.ShouldBe(["medicore-backups", "2026", "09", "2026-09-16-0100Z", "clinics"]);
        drive.StatusQueries.ShouldBe(1); // asked how much arrived, once, after the dropped chunk

        // The folders it made are found, not made again.
        await client.UploadAsync(Target(BackupProvider.GoogleDrive), "medicore-backups/2026/09/2026-09-16-0100Z/clinics/other.bak", file, sha, Ct);
        drive.FolderNames.Count.ShouldBe(5);
    }

    [Fact]
    public async Task Google_Drive_holding_different_bytes_than_were_sent_is_a_failed_upload()
    {
        var drive = new FakeGoogleDrive { CorruptChecksum = true };
        var client = new GoogleDriveBackupDestination(new Factory(drive), TimeProvider.System);
        var (file, sha) = await FileAsync(1024);

        var failure = await Should.ThrowAsync<InvalidOperationException>(() => client.UploadAsync(Target(BackupProvider.GoogleDrive), "b/platform.bak", file, sha, Ct));
        failure.Message.ShouldContain("changed on the way");
    }

    [Fact]
    public async Task OneDrive_sends_large_files_through_a_session_without_the_token_and_resumes_where_it_says()
    {
        var onedrive = new FakeOneDrive { FailChunkOnce = 1, RotateRefreshToken = true };
        var client = new OneDriveBackupDestination(new Factory(onedrive), TimeProvider.System);
        var (file, sha) = await FileAsync(25 * 1024 * 1024); // three chunks of 10 MiB
        string? rotated = null;

        var stored = await client.UploadAsync(Target(BackupProvider.OneDrive, token => rotated = token), "medicore-backups/2026/09/run/clinics/demo.bak", file, sha, Ct);

        stored.SizeBytes.ShouldBe(new FileInfo(file).Length);
        onedrive.Files[stored.RemoteId].ShouldBe(await File.ReadAllBytesAsync(file, Ct));
        onedrive.SessionPaths.ShouldBe(["medicore-backups/2026/09/run/clinics/demo.bak"]);
        onedrive.ChunksWithAuthorization.ShouldBe(0); // the session URL carries its own authorisation
        onedrive.StatusQueries.ShouldBe(1);

        // Microsoft handed back a new refresh token: it is passed on to be kept.
        rotated.ShouldBe("rotated-refresh-token");
    }

    [Fact]
    public async Task OneDrive_takes_a_small_file_in_one_request()
    {
        var onedrive = new FakeOneDrive();
        var client = new OneDriveBackupDestination(new Factory(onedrive), TimeProvider.System);
        var (file, sha) = await FileAsync(1500);

        var stored = await client.UploadAsync(Target(BackupProvider.OneDrive), "medicore-backups/run/platform.bak", file, sha, Ct);

        stored.SizeBytes.ShouldBe(1500);
        onedrive.SessionPaths.ShouldBeEmpty();
        onedrive.SimplePaths.ShouldBe(["medicore-backups/run/platform.bak"]);
    }

    [Fact]
    public async Task Permission_withdrawn_at_the_account_says_to_connect_it_again()
    {
        var drive = new FakeGoogleDrive { RefuseRefresh = true };
        var client = new GoogleDriveBackupDestination(new Factory(drive), TimeProvider.System);
        var (file, sha) = await FileAsync(10);

        var failure = await Should.ThrowAsync<InvalidOperationException>(() => client.UploadAsync(Target(BackupProvider.GoogleDrive), "b/x.bak", file, sha, Ct));
        failure.Message.ShouldContain("Connect it again");
    }

    [Fact]
    public void The_sign_in_asks_only_for_the_files_MediCore_makes_with_PKCE_and_for_a_lasting_permission()
    {
        var callback = new Uri("https://admin.medicore.local/api/platform/backups/oauth/callback");
        var google = System.Web.HttpUtility.ParseQueryString(new GoogleDriveBackupDestination(new Factory(new FakeGoogleDrive()), TimeProvider.System)
            .AuthorizeUri("client", callback, "7.state", "challenge").Query);
        google["scope"].ShouldBe("openid email https://www.googleapis.com/auth/drive.file");
        google["access_type"].ShouldBe("offline");
        google["code_challenge_method"].ShouldBe("S256");
        google["redirect_uri"].ShouldBe(callback.ToString());
        google["state"].ShouldBe("7.state");

        var microsoft = System.Web.HttpUtility.ParseQueryString(new OneDriveBackupDestination(new Factory(new FakeOneDrive()), TimeProvider.System)
            .AuthorizeUri("client", callback, "7.state", "challenge").Query);
        microsoft["scope"].ShouldBe("offline_access Files.ReadWrite.AppFolder User.Read");
        microsoft["code_challenge_method"].ShouldBe("S256");
        microsoft["redirect_uri"].ShouldBe(callback.ToString());
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private async Task<(string File, string Sha256)> FileAsync(int size)
    {
        var path = Path.Combine(_folder, Guid.NewGuid().ToString("N"));
        var bytes = RandomNumberGenerator.GetBytes(size);
        await File.WriteAllBytesAsync(path, bytes, Ct);
        return (path, Convert.ToHexStringLower(SHA256.HashData(bytes)));
    }

    private static BackupTarget Target(BackupProvider provider, Action<string>? rotated = null) => new()
    {
        DestinationId = 1,
        Provider = provider,
        Folder = "medicore-backups",
        KeyId = "client-id",
        Secret = "client-secret",
        RefreshToken = "refresh-token",
        RefreshTokenRotated = rotated,
    };

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static HttpResponseMessage Json(HttpStatusCode status, object body) =>
        new(status) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };

    private static (long From, long To, long Total)? Range(HttpRequestMessage request)
    {
        var header = request.Content?.Headers.TryGetValues("Content-Range", out var values) == true ? values.First() : null;
        var match = header is null ? null : Regex.Match(header, @"^bytes (\d+)-(\d+)/(\d+)$");
        return match is { Success: true }
            ? (long.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture), long.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture), long.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture))
            : null;
    }

    /// <summary>Enough of Google's token endpoint and Drive v3 for resumable uploads.</summary>
    private sealed class FakeGoogleDrive : HttpMessageHandler
    {
        private readonly ConcurrentDictionary<string, (string Name, string Parent)> _folders = new();
        private readonly ConcurrentDictionary<string, List<byte>> _sessions = new();
        private int _chunk;

        public int FailChunkOnce { get; init; } = -1;
        public bool CorruptChecksum { get; init; }
        public bool RefuseRefresh { get; init; }
        public int StatusQueries { get; private set; }
        public ConcurrentDictionary<string, byte[]> Files { get; } = new();
        public List<string> FolderNames { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var url = request.RequestUri!.ToString();
            if (url.StartsWith("https://oauth2.googleapis.com/token", StringComparison.Ordinal))
            {
                return RefuseRefresh
                    ? Json(HttpStatusCode.BadRequest, new { error = "invalid_grant", error_description = "Token has been expired or revoked." })
                    : Json(HttpStatusCode.OK, new { access_token = "google-access", expires_in = 3599 });
            }

            if (request.Method == HttpMethod.Get && url.Contains("/drive/v3/files?q=", StringComparison.Ordinal))
            {
                var query = Uri.UnescapeDataString(request.RequestUri.Query);
                var name = Regex.Match(query, "name = '([^']+)'").Groups[1].Value;
                var parent = Regex.Match(query, "'([^']+)' in parents").Groups[1].Value;
                var found = _folders.Where(f => f.Value.Name == name && f.Value.Parent == parent).Select(f => new { id = f.Key }).ToArray();
                return Json(HttpStatusCode.OK, new { files = found });
            }

            if (request.Method == HttpMethod.Post && url.StartsWith("https://www.googleapis.com/drive/v3/files", StringComparison.Ordinal))
            {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
                var id = $"folder-{_folders.Count + 1}";
                var name = body.RootElement.GetProperty("name").GetString()!;
                _folders[id] = (name, body.RootElement.GetProperty("parents")[0].GetString()!);
                FolderNames.Add(name);
                return Json(HttpStatusCode.OK, new { id });
            }

            if (request.Method == HttpMethod.Post && url.StartsWith("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", StringComparison.Ordinal))
            {
                request.Headers.Authorization!.Parameter.ShouldBe("google-access");
                var session = $"https://www.googleapis.com/upload/session/{Guid.NewGuid():N}";
                _sessions[session] = [];
                return new HttpResponseMessage(HttpStatusCode.OK) { Headers = { Location = new Uri(session) } };
            }

            if (request.Method == HttpMethod.Put && _sessions.TryGetValue(url, out var received))
            {
                var bytes = await request.Content!.ReadAsByteArrayAsync(cancellationToken);
                var header = request.Content.Headers.GetValues("Content-Range").First();
                if (header.StartsWith("bytes */", StringComparison.Ordinal))
                {
                    StatusQueries++;
                    return Incomplete(received.Count);
                }

                if (++_chunk == FailChunkOnce)
                {
                    throw new HttpRequestException("The connection was reset.");
                }

                var (from, to, total) = Range(request)!.Value;
                from.ShouldBe(received.Count);
                received.AddRange(bytes);
                (to + 1).ShouldBe(received.Count);
                if (received.Count < total)
                {
                    return Incomplete(received.Count);
                }

                var id = $"file-{Files.Count + 1}";
                Files[id] = [.. received];
                var sha = Convert.ToHexStringLower(SHA256.HashData(Files[id]));
                return Json(HttpStatusCode.OK, new { id, size = total.ToString(CultureInfo.InvariantCulture), sha256Checksum = CorruptChecksum ? new string('0', 64) : sha });
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }

        private static HttpResponseMessage Incomplete(int held)
        {
            var response = new HttpResponseMessage((HttpStatusCode)308);
            if (held > 0)
            {
                response.Headers.TryAddWithoutValidation("Range", $"bytes=0-{held - 1}");
            }

            return response;
        }
    }

    /// <summary>Enough of Microsoft's token endpoint and Graph for app-folder uploads.</summary>
    private sealed class FakeOneDrive : HttpMessageHandler
    {
        private readonly ConcurrentDictionary<string, List<byte>> _sessions = new();
        private int _chunk;

        public int FailChunkOnce { get; init; } = -1;
        public bool RotateRefreshToken { get; init; }
        public int StatusQueries { get; private set; }
        public int ChunksWithAuthorization { get; private set; }
        public ConcurrentDictionary<string, byte[]> Files { get; } = new();
        public List<string> SessionPaths { get; } = [];
        public List<string> SimplePaths { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var url = request.RequestUri!.ToString();
            if (url.StartsWith("https://login.microsoftonline.com/common/oauth2/v2.0/token", StringComparison.Ordinal))
            {
                return RotateRefreshToken
                    ? Json(HttpStatusCode.OK, new { access_token = "graph-access", expires_in = 3599, refresh_token = "rotated-refresh-token" })
                    : Json(HttpStatusCode.OK, new { access_token = "graph-access", expires_in = 3599 });
            }

            var approot = Regex.Match(Uri.UnescapeDataString(request.RequestUri.AbsolutePath), "/v1.0/me/drive/special/approot:/(.+):/(content|createUploadSession)$");
            if (approot.Success && approot.Groups[2].Value == "content")
            {
                request.Headers.Authorization!.Parameter.ShouldBe("graph-access");
                SimplePaths.Add(approot.Groups[1].Value);
                var bytes = await request.Content!.ReadAsByteArrayAsync(cancellationToken);
                var id = $"item-{Files.Count + 1}";
                Files[id] = bytes;
                return Json(HttpStatusCode.Created, new { id, size = bytes.LongLength });
            }

            if (approot.Success)
            {
                request.Headers.Authorization!.Parameter.ShouldBe("graph-access");
                SessionPaths.Add(approot.Groups[1].Value);
                var session = $"https://upload.onedrive.example/session/{Guid.NewGuid():N}";
                _sessions[session] = [];
                return Json(HttpStatusCode.OK, new { uploadUrl = session });
            }

            if (_sessions.TryGetValue(url, out var received))
            {
                if (request.Method == HttpMethod.Get)
                {
                    StatusQueries++;
                    return Json(HttpStatusCode.OK, new { nextExpectedRanges = new[] { $"{received.Count}-" } });
                }

                if (request.Headers.Authorization is not null)
                {
                    ChunksWithAuthorization++;
                }

                if (++_chunk == FailChunkOnce)
                {
                    throw new HttpRequestException("The connection was reset.");
                }

                var bytes = await request.Content!.ReadAsByteArrayAsync(cancellationToken);
                var (from, _, total) = Range(request)!.Value;
                from.ShouldBe(received.Count);
                received.AddRange(bytes);
                if (received.Count < total)
                {
                    return Json(HttpStatusCode.Accepted, new { nextExpectedRanges = new[] { $"{received.Count}-" } });
                }

                var id = $"item-{Files.Count + 1}";
                Files[id] = [.. received];
                return Json(HttpStatusCode.Created, new { id, size = total });
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }
    }
}
