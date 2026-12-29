using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;

namespace MediCore.Infrastructure.Backups;

/// <summary>
/// What Google Drive and OneDrive have in common (docs/25 §5): an account connected once with
/// OAuth 2.0 and PKCE, a refresh token kept encrypted, access tokens fetched from it and remembered
/// until just before they expire, and uploads sent in chunks that survive a dropped connection.
/// </summary>
public abstract class OAuthBackupDestination(IHttpClientFactory http, TimeProvider time) : IBackupDestinationClient, IBackupOAuthProvider
{
    public const string HttpClientName = "backups";

    /// <summary>How many times one chunk is sent again after a network failure or a busy service.</summary>
    protected const int ChunkRetries = 4;

    private readonly ConcurrentDictionary<string, (string Token, DateTime Expires)> _tokens = new(StringComparer.Ordinal);

    public abstract BackupProvider Provider { get; }

    protected abstract Uri TokenEndpoint { get; }

    /// <summary>What to ask for again when refreshing: Microsoft wants the scopes named; Google does not.</summary>
    protected abstract string? RefreshScope { get; }

    public abstract Uri AuthorizeUri(string clientId, Uri redirectUri, string state, string codeChallenge);

    public abstract Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default);

    public abstract Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default);

    public abstract Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default);

    public abstract Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default);

    /// <summary>Who connected it, from what the token exchange returned.</summary>
    protected abstract Task<string?> AccountAsync(JsonElement tokenResponse, string accessToken, CancellationToken cancellationToken);

    protected HttpClient Http() => http.CreateClient(HttpClientName);

    public async Task<OAuthGrant> RedeemAsync(string clientId, string clientSecret, Uri redirectUri, string code, string codeVerifier, CancellationToken cancellationToken = default)
    {
        var fields = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code,
            ["client_id"] = clientId,
            ["client_secret"] = clientSecret,
            ["redirect_uri"] = redirectUri.ToString(),
            ["code_verifier"] = codeVerifier,
        };
        if (RefreshScope is { } scope)
        {
            fields["scope"] = scope;
        }

        using var response = await Http().PostAsync(TokenEndpoint, new FormUrlEncodedContent(fields), cancellationToken);
        using var body = await ReadJsonAsync(response, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"The account did not grant access: {OAuthError(body.RootElement)}");
        }

        var root = body.RootElement;
        var refresh = root.TryGetProperty("refresh_token", out var r) ? r.GetString() : null;
        if (string.IsNullOrEmpty(refresh))
        {
            throw new InvalidOperationException("The account granted access but no lasting permission (no refresh token). Remove Medzivo's access from the account's security settings, then connect it again.");
        }

        var access = root.GetProperty("access_token").GetString()!;
        return new OAuthGrant(refresh, await AccountAsync(root, access, cancellationToken));
    }

    /// <summary>An access token for the destination: remembered until a minute before it expires, else fetched with the refresh token.</summary>
    protected async Task<string> AccessTokenAsync(BackupTarget target, CancellationToken cancellationToken)
    {
        if (target.RefreshToken is null || target.KeyId is null || target.Secret is null)
        {
            throw new InvalidOperationException("It is not connected to an account.");
        }

        var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{target.DestinationId}|{target.KeyId}|{target.RefreshToken}")));
        var now = time.GetUtcNow().UtcDateTime;
        if (_tokens.TryGetValue(key, out var cached) && cached.Expires > now)
        {
            return cached.Token;
        }

        var fields = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["grant_type"] = "refresh_token",
            ["refresh_token"] = target.RefreshToken,
            ["client_id"] = target.KeyId,
            ["client_secret"] = target.Secret,
        };
        if (RefreshScope is { } scope)
        {
            fields["scope"] = scope;
        }

        using var response = await Http().PostAsync(TokenEndpoint, new FormUrlEncodedContent(fields), cancellationToken);
        using var body = await ReadJsonAsync(response, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var error = body.RootElement.TryGetProperty("error", out var e) ? e.GetString() : null;
            throw new InvalidOperationException(error == "invalid_grant"
                ? "The account's permission has been withdrawn or has run out. Connect it again from Backups."
                : $"The account would not give a token: {OAuthError(body.RootElement)}");
        }

        var root = body.RootElement;
        var token = root.GetProperty("access_token").GetString()!;
        var seconds = root.TryGetProperty("expires_in", out var expires) && expires.TryGetInt32(out var s) ? s : 3600;

        // Microsoft may hand back a new refresh token; the old one stops working in time, so the new one is kept.
        if (root.TryGetProperty("refresh_token", out var rotated) && rotated.GetString() is { Length: > 0 } newToken && newToken != target.RefreshToken)
        {
            target.RefreshTokenRotated?.Invoke(newToken);
        }

        _tokens[key] = (token, now + TimeSpan.FromSeconds(Math.Max(60, seconds - 60)));
        return token;
    }

    protected async Task<HttpResponseMessage> SendAsync(BackupTarget target, HttpRequestMessage request, CancellationToken cancellationToken, HttpCompletionOption completion = HttpCompletionOption.ResponseContentRead)
    {
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await AccessTokenAsync(target, cancellationToken));
        return await Http().SendAsync(request, completion, cancellationToken);
    }

    protected static async Task<JsonDocument> ReadJsonAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        try
        {
            return JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text);
        }
        catch (JsonException)
        {
            return JsonDocument.Parse(JsonSerializer.Serialize(new { error = "unreadable", error_description = text.Length > 300 ? text[..300] : text }));
        }
    }

    /// <summary>Throws with the service's own words when the answer is not a success.</summary>
    protected static async Task EnsureAsync(HttpResponseMessage response, string doing, CancellationToken cancellationToken)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        using var body = await ReadJsonAsync(response, cancellationToken);
        var detail = body.RootElement.TryGetProperty("error", out var error)
            ? error.ValueKind == JsonValueKind.Object && error.TryGetProperty("message", out var message) ? message.GetString() : error.ToString()
            : null;
        throw new HttpRequestException($"{doing} failed: {(int)response.StatusCode} {detail ?? response.ReasonPhrase}", null, response.StatusCode);
    }

    protected static bool Transient(HttpStatusCode status) =>
        status is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests or HttpStatusCode.InternalServerError
            or HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout;

    protected static Task PauseAsync(int attempt, CancellationToken cancellationToken) =>
        Task.Delay(TimeSpan.FromSeconds(Math.Pow(2, attempt)), cancellationToken);

    protected static string ContentRange(long from, long to, long total) =>
        string.Create(CultureInfo.InvariantCulture, $"bytes {from}-{to}/{total}");

    private static string OAuthError(JsonElement root) =>
        root.TryGetProperty("error_description", out var d) && d.GetString() is { Length: > 0 } description
            ? description
            : root.TryGetProperty("error", out var e) ? e.ToString() : "no reason given";
}

/// <summary>
/// Backups to a Google Drive (docs/25 §5.1). The scope is <c>drive.file</c>: MediCore sees only the
/// files and folders it made, never the rest of the drive. Uploads are resumable, in 8 MiB chunks,
/// and Drive's own SHA-256 of the file is checked against ours.
/// </summary>
public sealed class GoogleDriveBackupDestination(IHttpClientFactory http, TimeProvider time) : OAuthBackupDestination(http, time)
{
    public const string Scope = "openid email https://www.googleapis.com/auth/drive.file";
    private const string FolderType = "application/vnd.google-apps.folder";
    private const int ChunkSize = 8 * 1024 * 1024; // a multiple of 256 KiB, as Drive asks

    private static readonly Uri Files = new("https://www.googleapis.com/drive/v3/files");
    private static readonly Uri Uploads = new("https://www.googleapis.com/upload/drive/v3/files");

    public override BackupProvider Provider => BackupProvider.GoogleDrive;

    protected override Uri TokenEndpoint { get; } = new("https://oauth2.googleapis.com/token");

    protected override string? RefreshScope => null;

    public override Uri AuthorizeUri(string clientId, Uri redirectUri, string state, string codeChallenge) =>
        new(string.Create(CultureInfo.InvariantCulture,
            $"https://accounts.google.com/o/oauth2/v2/auth?client_id={Uri.EscapeDataString(clientId)}&redirect_uri={Uri.EscapeDataString(redirectUri.ToString())}" +
            $"&response_type=code&scope={Uri.EscapeDataString(Scope)}&access_type=offline&prompt=consent&include_granted_scopes=false" +
            $"&state={Uri.EscapeDataString(state)}&code_challenge={codeChallenge}&code_challenge_method=S256"));

    /// <summary>
    /// The email, from the ID token Google's token endpoint returned to us directly over TLS — which
    /// is what OpenID Connect allows in place of checking its signature.
    /// </summary>
    protected override Task<string?> AccountAsync(JsonElement tokenResponse, string accessToken, CancellationToken cancellationToken)
    {
        if (!tokenResponse.TryGetProperty("id_token", out var idToken) || idToken.GetString()?.Split('.') is not [_, var payload, _])
        {
            return Task.FromResult<string?>(null);
        }

        try
        {
            var padded = payload.Replace('-', '+').Replace('_', '/');
            padded = padded.PadRight(padded.Length + ((4 - (padded.Length % 4)) % 4), '=');
            using var claims = JsonDocument.Parse(Convert.FromBase64String(padded));
            return Task.FromResult(claims.RootElement.TryGetProperty("email", out var email) ? email.GetString() : null);
        }
        catch (Exception ex) when (ex is FormatException or JsonException)
        {
            return Task.FromResult<string?>(null);
        }
    }

    public override async Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default)
    {
        var (folders, name) = Split(path);
        var parent = await FolderAsync(target, folders, cancellationToken);
        var total = new FileInfo(localFile).Length;

        // 1. Open a resumable session.
        using var open = new HttpRequestMessage(HttpMethod.Post, $"{Uploads}?uploadType=resumable&fields=id,size,sha256Checksum")
        {
            Content = JsonContent(new { name, parents = new[] { parent } }),
        };
        open.Headers.Add("X-Upload-Content-Type", "application/octet-stream");
        open.Headers.Add("X-Upload-Content-Length", total.ToString(CultureInfo.InvariantCulture));
        using var opened = await SendAsync(target, open, cancellationToken);
        await EnsureAsync(opened, "Starting the upload to Google Drive", cancellationToken);
        var session = opened.Headers.Location ?? throw new InvalidOperationException("Google Drive did not return an upload session.");

        // 2. Send the file in chunks; after a failure, ask Drive how much it has, and carry on from there.
        using var file = new FileStream(localFile, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        var buffer = new byte[ChunkSize];
        long sent = 0;
        JsonDocument? done = null;
        try
        {
            while (done is null)
            {
                for (var attempt = 0; ; attempt++)
                {
                    try
                    {
                        file.Position = sent;
                        var read = total == 0 ? 0 : await file.ReadAtLeastAsync(buffer.AsMemory(0, (int)Math.Min(ChunkSize, total - sent)), (int)Math.Min(ChunkSize, total - sent), false, cancellationToken);
                        using var chunk = new HttpRequestMessage(HttpMethod.Put, session) { Content = new ByteArrayContent(buffer, 0, read) };
                        chunk.Content.Headers.Add("Content-Range", total == 0 ? "bytes */0" : ContentRange(sent, sent + read - 1, total));
                        using var answer = await Http().SendAsync(chunk, cancellationToken);
                        if ((int)answer.StatusCode == 308)
                        {
                            sent = Received(answer);
                            break;
                        }

                        if (answer.IsSuccessStatusCode)
                        {
                            done = await ReadJsonAsync(answer, cancellationToken);
                            break;
                        }

                        if (!Transient(answer.StatusCode) || attempt >= ChunkRetries)
                        {
                            await EnsureAsync(answer, "Uploading to Google Drive", cancellationToken);
                        }
                    }
                    catch (HttpRequestException ex) when (ex.StatusCode is null && attempt < ChunkRetries)
                    {
                        // The connection dropped: fall through to ask how much arrived.
                    }

                    await PauseAsync(attempt, cancellationToken);
                    sent = await ResumeFromAsync(session, total, cancellationToken) is { } position ? position : sent;
                }
            }

            var root = done.RootElement;
            var id = root.GetProperty("id").GetString()!;
            var size = long.Parse(root.GetProperty("size").GetString() ?? "-1", CultureInfo.InvariantCulture);
            if (root.TryGetProperty("sha256Checksum", out var checksum) && checksum.GetString() is { Length: > 0 } theirs
                && !string.Equals(theirs, sha256, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"Google Drive's SHA-256 of {name} is {theirs}, not {sha256}: the file changed on the way.");
            }

            return new StoredFile(id, size);
        }
        finally
        {
            done?.Dispose();
        }
    }

    /// <summary>After a failure: how many bytes Drive holds (308 with a Range), or null to send the chunk again as it was.</summary>
    private async Task<long?> ResumeFromAsync(Uri session, long total, CancellationToken cancellationToken)
    {
        try
        {
            using var ask = new HttpRequestMessage(HttpMethod.Put, session) { Content = new ByteArrayContent([]) };
            ask.Content.Headers.Add("Content-Range", string.Create(CultureInfo.InvariantCulture, $"bytes */{total}"));
            using var answer = await Http().SendAsync(ask, cancellationToken);
            return (int)answer.StatusCode == 308 ? Received(answer) : null;
        }
        catch (HttpRequestException)
        {
            return null;
        }
    }

    /// <summary>Drive's Range header, <c>bytes=0-41</c>, says 42 bytes arrived; none when it is missing.</summary>
    private static long Received(HttpResponseMessage answer) =>
        answer.Headers.TryGetValues("Range", out var values)
        && values.FirstOrDefault()?.Split('-') is [_, var last]
        && long.TryParse(last, NumberStyles.None, CultureInfo.InvariantCulture, out var end)
            ? end + 1
            : 0;

    public override async Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, $"{Files}/{Uri.EscapeDataString(remoteId)}?alt=media");
        var response = await SendAsync(target, request, cancellationToken, HttpCompletionOption.ResponseHeadersRead);
        await EnsureAsync(response, "Reading the backup from Google Drive", cancellationToken);
        return new OwnedStream(await response.Content.ReadAsStreamAsync(cancellationToken), response, request);
    }

    public override async Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, $"{Files}/{Uri.EscapeDataString(remoteId)}");
        using var response = await SendAsync(target, request, cancellationToken);
        if (response.StatusCode != HttpStatusCode.NotFound)
        {
            await EnsureAsync(response, "Deleting an old backup from Google Drive", cancellationToken);
        }
    }

    public override async Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default)
    {
        var test = Path.Combine(Path.GetTempPath(), $"medicore-test-{Guid.NewGuid():N}.txt");
        await File.WriteAllTextAsync(test, "Medzivo checked it can write backups here.\n", cancellationToken);
        try
        {
            var sha = Convert.ToHexStringLower(SHA256.HashData(await File.ReadAllBytesAsync(test, cancellationToken)));
            var stored = await UploadAsync(target, $"{target.Folder}/.medicore-test.txt", test, sha, cancellationToken);
            if (stored.SizeBytes != new FileInfo(test).Length)
            {
                throw new InvalidOperationException("Google Drive holds a different size of the test file than was sent.");
            }

            await DeleteAsync(target, stored.RemoteId, cancellationToken);
            return $"Google Drive, in {target.Folder}, and removed it again";
        }
        finally
        {
            File.Delete(test);
        }
    }

    /// <summary>
    /// The folder a file goes in, made where missing. With <c>drive.file</c> MediCore sees only folders
    /// it made itself — a folder of the same name made by hand is a different folder to it.
    /// </summary>
    private async Task<string> FolderAsync(BackupTarget target, IReadOnlyList<string> path, CancellationToken cancellationToken)
    {
        var parent = "root";
        foreach (var name in path)
        {
            // Names are checked to letters, digits, dots, hyphens and underscores: nothing to escape in the query.
            var query = Uri.EscapeDataString($"name = '{name}' and mimeType = '{FolderType}' and '{parent}' in parents and trashed = false");
            using var find = new HttpRequestMessage(HttpMethod.Get, $"{Files}?q={query}&fields=files(id)&spaces=drive&pageSize=1");
            using var found = await SendAsync(target, find, cancellationToken);
            await EnsureAsync(found, "Finding the backup folder in Google Drive", cancellationToken);
            using var list = await ReadJsonAsync(found, cancellationToken);
            if (list.RootElement.GetProperty("files") is { ValueKind: JsonValueKind.Array } files && files.GetArrayLength() > 0)
            {
                parent = files[0].GetProperty("id").GetString()!;
                continue;
            }

            using var make = new HttpRequestMessage(HttpMethod.Post, $"{Files}?fields=id")
            {
                Content = JsonContent(new { name, mimeType = FolderType, parents = new[] { parent } }),
            };
            using var made = await SendAsync(target, make, cancellationToken);
            await EnsureAsync(made, "Making the backup folder in Google Drive", cancellationToken);
            using var folder = await ReadJsonAsync(made, cancellationToken);
            parent = folder.RootElement.GetProperty("id").GetString()!;
        }

        return parent;
    }

    private static (IReadOnlyList<string> Folders, string Name) Split(string path)
    {
        var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return (parts[..^1], parts[^1]);
    }

    private static StringContent JsonContent(object value) =>
        new(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json");
}

/// <summary>
/// Backups to a OneDrive, personal or work (docs/25 §5.2). The scope is
/// <c>Files.ReadWrite.AppFolder</c>: MediCore writes only to its own app folder
/// (<c>Apps/&lt;app name&gt;</c>), never the rest of the drive. Files under 4 MiB go in one request;
/// larger ones through an upload session in 10 MiB chunks.
/// </summary>
public sealed class OneDriveBackupDestination(IHttpClientFactory http, TimeProvider time) : OAuthBackupDestination(http, time)
{
    public const string Scope = "offline_access Files.ReadWrite.AppFolder User.Read";
    private const int SimpleUploadLimit = 4 * 1024 * 1024;
    private const int ChunkSize = 32 * 320 * 1024; // 10 MiB, a multiple of 320 KiB as OneDrive asks

    private static readonly Uri Graph = new("https://graph.microsoft.com/v1.0/");

    public override BackupProvider Provider => BackupProvider.OneDrive;

    protected override Uri TokenEndpoint { get; } = new("https://login.microsoftonline.com/common/oauth2/v2.0/token");

    protected override string? RefreshScope => Scope;

    public override Uri AuthorizeUri(string clientId, Uri redirectUri, string state, string codeChallenge) =>
        new(string.Create(CultureInfo.InvariantCulture,
            $"https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id={Uri.EscapeDataString(clientId)}&response_type=code" +
            $"&redirect_uri={Uri.EscapeDataString(redirectUri.ToString())}&response_mode=query&scope={Uri.EscapeDataString(Scope)}" +
            $"&state={Uri.EscapeDataString(state)}&code_challenge={codeChallenge}&code_challenge_method=S256&prompt=select_account"));

    protected override async Task<string?> AccountAsync(JsonElement tokenResponse, string accessToken, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(Graph, "me?$select=mail,userPrincipalName"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var response = await Http().SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            return null;
        }

        using var me = await ReadJsonAsync(response, cancellationToken);
        return me.RootElement.TryGetProperty("mail", out var mail) && mail.GetString() is { Length: > 0 } address
            ? address
            : me.RootElement.TryGetProperty("userPrincipalName", out var upn) ? upn.GetString() : null;
    }

    public override async Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default)
    {
        var total = new FileInfo(localFile).Length;
        using var item = total < SimpleUploadLimit
            ? await SimpleUploadAsync(target, path, localFile, cancellationToken)
            : await SessionUploadAsync(target, path, localFile, total, cancellationToken);

        var root = item.RootElement;
        return new StoredFile(root.GetProperty("id").GetString()!, root.GetProperty("size").GetInt64());
    }

    private async Task<JsonDocument> SimpleUploadAsync(BackupTarget target, string path, string localFile, CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            await using var file = new FileStream(localFile, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
            using var request = new HttpRequestMessage(HttpMethod.Put, new Uri(Graph, $"me/drive/special/approot:/{EscapePath(path)}:/content?@microsoft.graph.conflictBehavior=replace"))
            {
                Content = new StreamContent(file),
            };
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            using var response = await SendAsync(target, request, cancellationToken);
            if (response.IsSuccessStatusCode)
            {
                return await ReadJsonAsync(response, cancellationToken);
            }

            if (!Transient(response.StatusCode) || attempt >= ChunkRetries)
            {
                await EnsureAsync(response, "Uploading to OneDrive", cancellationToken);
            }

            await PauseAsync(attempt, cancellationToken);
        }
    }

    private async Task<JsonDocument> SessionUploadAsync(BackupTarget target, string path, string localFile, long total, CancellationToken cancellationToken)
    {
        using var open = new HttpRequestMessage(HttpMethod.Post, new Uri(Graph, $"me/drive/special/approot:/{EscapePath(path)}:/createUploadSession"))
        {
            Content = new StringContent("{\"item\":{\"@microsoft.graph.conflictBehavior\":\"replace\"}}", Encoding.UTF8, "application/json"),
        };
        using var opened = await SendAsync(target, open, cancellationToken);
        await EnsureAsync(opened, "Starting the upload to OneDrive", cancellationToken);
        using var sessionJson = await ReadJsonAsync(opened, cancellationToken);
        var session = new Uri(sessionJson.RootElement.GetProperty("uploadUrl").GetString()!);

        await using var file = new FileStream(localFile, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        var buffer = new byte[ChunkSize];
        long sent = 0;
        while (true)
        {
            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    file.Position = sent;
                    var length = (int)Math.Min(ChunkSize, total - sent);
                    var read = await file.ReadAtLeastAsync(buffer.AsMemory(0, length), length, false, cancellationToken);

                    // The session URL carries its own authorisation: sending the token as well is refused.
                    using var chunk = new HttpRequestMessage(HttpMethod.Put, session) { Content = new ByteArrayContent(buffer, 0, read) };
                    chunk.Content.Headers.Add("Content-Range", ContentRange(sent, sent + read - 1, total));
                    using var answer = await Http().SendAsync(chunk, cancellationToken);
                    if (answer.StatusCode == HttpStatusCode.Accepted)
                    {
                        sent += read;
                        break;
                    }

                    if (answer.IsSuccessStatusCode)
                    {
                        return await ReadJsonAsync(answer, cancellationToken);
                    }

                    if (!Transient(answer.StatusCode) || attempt >= ChunkRetries)
                    {
                        await EnsureAsync(answer, "Uploading to OneDrive", cancellationToken);
                    }
                }
                catch (HttpRequestException ex) when (ex.StatusCode is null && attempt < ChunkRetries)
                {
                    // The connection dropped: ask the session how much arrived.
                }

                await PauseAsync(attempt, cancellationToken);
                sent = await NextExpectedAsync(session, cancellationToken) ?? sent;
            }
        }
    }

    /// <summary>After a failure: where the session expects the next byte, from its <c>nextExpectedRanges</c>.</summary>
    private async Task<long?> NextExpectedAsync(Uri session, CancellationToken cancellationToken)
    {
        try
        {
            using var response = await Http().GetAsync(session, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }

            using var status = await ReadJsonAsync(response, cancellationToken);
            return status.RootElement.TryGetProperty("nextExpectedRanges", out var ranges) && ranges.GetArrayLength() > 0
                   && ranges[0].GetString()?.Split('-')[0] is { } start
                   && long.TryParse(start, NumberStyles.None, CultureInfo.InvariantCulture, out var next)
                ? next
                : null;
        }
        catch (HttpRequestException)
        {
            return null;
        }
    }

    public override async Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default)
    {
        // Graph answers with a redirect to a pre-authorised download address; the token is not sent on to it.
        var request = new HttpRequestMessage(HttpMethod.Get, new Uri(Graph, $"me/drive/items/{Uri.EscapeDataString(remoteId)}/content"));
        var response = await SendAsync(target, request, cancellationToken, HttpCompletionOption.ResponseHeadersRead);
        await EnsureAsync(response, "Reading the backup from OneDrive", cancellationToken);
        return new OwnedStream(await response.Content.ReadAsStreamAsync(cancellationToken), response, request);
    }

    public override async Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(Graph, $"me/drive/items/{Uri.EscapeDataString(remoteId)}"));
        using var response = await SendAsync(target, request, cancellationToken);
        if (response.StatusCode != HttpStatusCode.NotFound)
        {
            await EnsureAsync(response, "Deleting an old backup from OneDrive", cancellationToken);
        }
    }

    public override async Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default)
    {
        var test = Path.Combine(Path.GetTempPath(), $"medicore-test-{Guid.NewGuid():N}.txt");
        await File.WriteAllTextAsync(test, "Medzivo checked it can write backups here.\n", cancellationToken);
        try
        {
            var stored = await UploadAsync(target, $"{target.Folder}/.medicore-test.txt", test, string.Empty, cancellationToken);
            if (stored.SizeBytes != new FileInfo(test).Length)
            {
                throw new InvalidOperationException("OneDrive holds a different size of the test file than was sent.");
            }

            await DeleteAsync(target, stored.RemoteId, cancellationToken);
            return $"OneDrive, in its app folder under {target.Folder}, and removed it again";
        }
        finally
        {
            File.Delete(test);
        }
    }

    private static string EscapePath(string path) =>
        string.Join('/', path.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.EscapeDataString));
}

/// <summary>A response body that releases its response, and the request that made it, when the download is done.</summary>
internal sealed class OwnedStream(Stream inner, HttpResponseMessage response, HttpRequestMessage request) : Stream
{
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();

    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);

    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => inner.ReadAsync(buffer, cancellationToken);

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => inner.ReadAsync(buffer, offset, count, cancellationToken);

    public override void Flush()
    {
    }

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

    public override void SetLength(long value) => throw new NotSupportedException();

    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            inner.Dispose();
            response.Dispose();
            request.Dispose();
        }

        base.Dispose(disposing);
    }
}
