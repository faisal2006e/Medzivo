using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Infrastructure.Files;
using MediCore.Infrastructure.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Npgsql;

namespace MediCore.Infrastructure.Backups;

/// <summary>Where and how this server makes backups (docs/25 §2).</summary>
public sealed class BackupOptions
{
    public const string Section = "Backups";

    /// <summary>
    /// The folder backup files are written to before they are sent on; only this server's account
    /// should be able to read it. Unset: backups are not set up on this server.
    /// </summary>
    public string? Folder { get; set; }

    /// <summary>PostgreSQL's bin folder, for pg_dump and pg_restore. It must be the server's version or newer.</summary>
    public string PgBin { get; set; } = string.Empty;

    /// <summary>Whether this process runs the backup job; switch it off on all but one node, or in a test.</summary>
    public bool Job { get; set; } = true;

    /// <summary>How often the job looks for a backup due, one to try again, or "Back up now".</summary>
    public int PollSeconds { get; set; } = 60;

    /// <summary>The longest one database's backup and check may take.</summary>
    public int CommandTimeoutMinutes { get; set; } = 60;
}

/// <summary>
/// The destinations' secrets, encrypted with AES-256-GCM under a key derived from the signing key
/// (HKDF, a label of its own), as the portal's authenticator secrets are. A copy of the platform
/// database alone does not hand over a bucket or a drive — and a new signing key means the secrets
/// saved under the old one are entered again.
/// </summary>
public sealed class BackupSecrets(IOptions<JwtOptions> jwtOptions) : IBackupSecrets
{
    private const int NonceSize = 12;
    private const int TagSize = 16;

    private readonly byte[] _key = HKDF.DeriveKey(
        HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-backup-secrets-v1"));

    private readonly byte[] _hashKey = HKDF.DeriveKey(
        HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-backup-state-v1"));

    // Download links have a key of their own: a secret saved under the secrets' key never opens as a link.
    private readonly byte[] _linkKey = HKDF.DeriveKey(
        HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-backup-download-v1"));

    public string Protect(string secret) => Encrypt(_key, secret);

    public string Unprotect(string protectedSecret)
    {
        try
        {
            return Decrypt(_key, protectedSecret);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            throw new BackupSecretUnreadableException(
                "A saved secret for this destination cannot be read on this server — the signing key has changed since it was saved. Enter the key or client secret again, and connect the account again.",
                ex);
        }
    }

    public string Hash(string value) => Convert.ToHexString(HMACSHA256.HashData(_hashKey, Encoding.UTF8.GetBytes(value)));

    public string SealLink(string payload) => Encrypt(_linkKey, payload);

    public string? OpenLink(string sealedLink)
    {
        try
        {
            return Decrypt(_linkKey, sealedLink);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            return null;
        }
    }

    private static string Encrypt(byte[] key, string value)
    {
        var plain = Encoding.UTF8.GetBytes(value);
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagSize];
        using (var aes = new AesGcm(key, TagSize))
        {
            aes.Encrypt(nonce, plain, cipher, tag);
        }

        return Convert.ToBase64String([.. nonce, .. cipher, .. tag]);
    }

    private static string Decrypt(byte[] key, string value)
    {
        var all = Convert.FromBase64String(value);
        if (all.Length < NonceSize + TagSize)
        {
            throw new CryptographicException("Too short.");
        }

        var plain = new byte[all.Length - NonceSize - TagSize];
        using (var aes = new AesGcm(key, TagSize))
        {
            aes.Decrypt(all.AsSpan(0, NonceSize), all.AsSpan(NonceSize, plain.Length), all.AsSpan(all.Length - TagSize), plain);
        }

        return Encoding.UTF8.GetString(plain);
    }
}

/// <summary>
/// PostgreSQL's own backup: <c>pg_dump</c> in its custom format, one consistent snapshot of the
/// database while people work, then <c>pg_restore</c> reading every byte of the file back as a restore
/// would. The password goes in the program's environment, never on its command line.
/// </summary>
public sealed class PgDumpBackupWriter(IOptions<BackupOptions> options, IConfiguration configuration, IHostEnvironment? environment = null) : IDatabaseBackupWriter
{
    public string? Folder { get; } = string.IsNullOrWhiteSpace(options.Value.Folder)
        ? null
        : LocalFiles.Resolve(options.Value.Folder, environment);

    public string? Missing =>
        Folder is null ? "Backups are not set up on this server: Backups:Folder names no folder to write them to."
        : configuration.GetConnectionString("Default") is null ? "Backups are not set up on this server: there is no database connection."
        : !File.Exists(Tool("pg_dump")) || !File.Exists(Tool("pg_restore")) ? "Backups are not set up on this server: Backups:PgBin must name PostgreSQL's bin folder, where pg_dump is."
        : null;

    public async Task BackupAsync(string databaseName, string file, CancellationToken cancellationToken = default)
    {
        var server = ConnectionFor(databaseName);
        await RunAsync(
            "pg_dump",
            [
                "--host", server.Host ?? "localhost",
                "--port", server.Port.ToString(CultureInfo.InvariantCulture),
                "--username", server.Username ?? string.Empty,
                "--dbname", databaseName,
                "--format=custom",
                "--compress=6",
                "--no-password",
                "--file", file,
            ],
            server.Password,
            cancellationToken);

        // --list reads the contents page only; writing the script to nowhere decompresses every row.
        var contents = await RunAsync("pg_restore", ["--list", file], null, cancellationToken);
        if (!contents.Contains(" TABLE DATA ", StringComparison.Ordinal))
        {
            throw new InvalidOperationException("The backup was read back and holds no table data.");
        }

        await RunAsync("pg_restore", ["--file", OperatingSystem.IsWindows() ? "NUL" : "/dev/null", file], null, cancellationToken);
    }

    private string Tool(string name) => Path.Combine(options.Value.PgBin, OperatingSystem.IsWindows() ? name + ".exe" : name);

    /// <summary>The platform's own connection for the platform database; the clinics' server for a clinic's.</summary>
    private NpgsqlConnectionStringBuilder ConnectionFor(string databaseName)
    {
        if (configuration.GetConnectionString("Platform") is { } platform
            && new NpgsqlConnectionStringBuilder(platform) is var own
            && string.Equals(own.Database, databaseName, StringComparison.Ordinal))
        {
            return own;
        }

        return new NpgsqlConnectionStringBuilder(configuration.GetConnectionString("Default") ?? throw new InvalidOperationException("Connection string 'Default' is not configured."));
    }

    private async Task<string> RunAsync(string tool, IReadOnlyList<string> arguments, string? password, CancellationToken cancellationToken)
    {
        var start = new ProcessStartInfo(Tool(tool)) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
        foreach (var argument in arguments)
        {
            start.ArgumentList.Add(argument);
        }

        if (password is not null)
        {
            start.Environment["PGPASSWORD"] = password;
        }

        using var process = Process.Start(start) ?? throw new InvalidOperationException($"{tool} did not start.");
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(TimeSpan.FromMinutes(Math.Max(1, options.Value.CommandTimeoutMinutes)));
        try
        {
            var output = process.StandardOutput.ReadToEndAsync(limit.Token);
            var error = process.StandardError.ReadToEndAsync(limit.Token);
            await process.WaitForExitAsync(limit.Token);
            var said = (await error).Trim();
            return process.ExitCode == 0
                ? await output
                : throw new InvalidOperationException($"{tool} stopped with code {process.ExitCode}: {(said.Length > 600 ? said[..600] + "…" : said)}");
        }
        catch (OperationCanceledException)
        {
            // Stopped here or out of time: never leave the program running on its own.
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }

            cancellationToken.ThrowIfCancellationRequested();
            throw new TimeoutException($"{tool} took longer than {options.Value.CommandTimeoutMinutes} minutes and was stopped.");
        }
    }
}

/// <summary>
/// A clinic's uploaded files as one zip (docs/25 §2): its media — patients' photographs, the logo — under
/// <c>media/</c>, and its private files — clinical documents, signatures — under <c>private/</c>. A clinic with no
/// uploads still gets a zip, empty, so a restore of it is simply a restore of nothing.
/// </summary>
public sealed class ClinicFilesArchiver(IOptions<FileStorageOptions> options, IHostEnvironment? environment = null) : IClinicFilesArchiver
{
    public bool HasFiles(string clinicCode) =>
        LocalFiles.HasFiles(Path.Combine(LocalFiles.Resolve(options.Value.Root, environment), clinicCode))
        || LocalFiles.HasFiles(Path.Combine(LocalFiles.Resolve(options.Value.PrivateRoot, environment), clinicCode));

    public async Task<int> ArchiveAsync(string clinicCode, string file, CancellationToken cancellationToken = default)
    {
        var media = Path.Combine(LocalFiles.Resolve(options.Value.Root, environment), clinicCode);
        var privateFiles = Path.Combine(LocalFiles.Resolve(options.Value.PrivateRoot, environment), clinicCode);

        var count = 0;
        var stream = new FileStream(file, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);
        await using (stream.ConfigureAwait(false))
        {
            await using var zip = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: false);
            count += await AddFolderAsync(zip, media, "media", cancellationToken);
            count += await AddFolderAsync(zip, privateFiles, "private", cancellationToken);
        }

        return count;
    }

    private static async Task<int> AddFolderAsync(ZipArchive zip, string folder, string entryRoot, CancellationToken cancellationToken)
    {
        if (!Directory.Exists(folder))
        {
            return 0;
        }

        var count = 0;
        foreach (var path in Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories).Order(StringComparer.Ordinal))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var relative = Path.GetRelativePath(folder, path).Replace('\\', '/');

            // Images and PDFs are compressed already: storing them saves the time for no space lost.
            var entry = zip.CreateEntry($"{entryRoot}/{relative}", CompressionLevel.NoCompression);
            entry.LastWriteTime = File.GetLastWriteTimeUtc(path);
            await using var source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 81920, useAsync: true);
            await using var target = await entry.OpenAsync(cancellationToken);
            await source.CopyToAsync(target, cancellationToken);
            count++;
        }

        return count;
    }
}
