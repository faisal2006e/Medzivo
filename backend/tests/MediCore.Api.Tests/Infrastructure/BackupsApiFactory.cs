using System.Collections.Concurrent;
using System.Net.Http.Json;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Backups;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// MediCore with many clinics, backing up to buckets kept in memory — through the real connector
/// destination — and to Google Drive and OneDrive stand-ins that keep what they are given (docs/25 §8).
/// The database writer is a stand-in too: PostgreSQL writes a real backup as its own service account,
/// onto its own disk — which a test host in CI cannot read. The real writer is tested on its own, where
/// PostgreSQL's disk is this machine's (PgDumpBackupWriterTests). The background job is off, and the
/// schedule starts switched off: the tests take each look themselves, and a test that wants the
/// schedule sets it.
/// </summary>
public class BackupsApiFactory : PlatformApiFactory, IAsyncLifetime
{
    public BackupsApiFactory()
    {
        BackupFolder = Path.Combine(Path.GetTempPath(), "medicore-backup-tests", Guid.NewGuid().ToString("N"));
        Set("Backups:Folder", BackupFolder);
        Set("Backups:Job", "false");
    }

    public string BackupFolder { get; }

    public FakeDestination GoogleDrive { get; } = new(BackupProvider.GoogleDrive);

    public FakeDestination OneDrive { get; } = new(BackupProvider.OneDrive);

    public FakeDatabaseWriter Writer { get; } = new();

    protected override void ConfigureServices(IServiceCollection services)
    {
        services.RemoveAll<IBackupDestinationClient>();
        services.RemoveAll<IBackupOAuthProvider>();
        services.RemoveAll<IDatabaseBackupWriter>();
        services.AddSingleton<IBackupDestinationClient>(sp => sp.GetRequiredService<ConnectorBackupDestination>());
        foreach (var destination in new[] { GoogleDrive, OneDrive })
        {
            services.AddSingleton<IBackupDestinationClient>(destination);
        }

        services.AddSingleton<IBackupOAuthProvider>(GoogleDrive);
        services.AddSingleton<IBackupOAuthProvider>(OneDrive);
        services.AddSingleton<IDatabaseBackupWriter>(sp => new FakeDatabaseWriter.Bound(Writer, BackupFolder));
    }

    /// <summary>A fresh estate backs up every eight hours; the backup tests switch that off until one wants it.</summary>
    protected virtual bool ScheduleOffAtStart => true;

    public new async ValueTask InitializeAsync()
    {
        if (!ScheduleOffAtStart)
        {
            return;
        }

        using var owner = await OwnerAsync();
        await owner.PutAsJsonAsync("/api/platform/backups/settings", new { enabled = false, everyHours = 8, firstAtUtc = "01:00", keepLocalRuns = 1, destinationId = (int?)null, rowVersion = (string?)null }).OkAsync();
    }

    public new async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        if (Directory.Exists(BackupFolder))
        {
            Directory.Delete(BackupFolder, recursive: true);
        }
    }
}

/// <summary>
/// An estate as a new installation has it — the schedule untouched, no storage set up — for the tests
/// of what happens before, and as, storage is first set up (docs/26 §4).
/// </summary>
public sealed class FreshEstateFactory : BackupsApiFactory
{
    protected override bool ScheduleOffAtStart => false;
}

/// <summary>A destination that keeps each file it is sent, and can be told to refuse one.</summary>
public sealed class FakeDestination(BackupProvider provider) : IBackupDestinationClient, IBackupOAuthProvider
{
    public BackupProvider Provider => provider;

    /// <summary>What it holds, by path.</summary>
    public ConcurrentDictionary<string, byte[]> Files { get; } = new(StringComparer.Ordinal);

    /// <summary>Every upload, in order — a file sent twice appears twice.</summary>
    public ConcurrentQueue<string> Uploads { get; } = new();

    public ConcurrentQueue<string> Deleted { get; } = new();

    /// <summary>Uploads whose path contains this fail, as many times as <see cref="FailuresLeft"/> says.</summary>
    public string? FailPathContaining { get; set; }

    public int FailuresLeft { get; set; }

    /// <summary>A failing upload times out instead — as HttpClient does, with a cancellation of its own.</summary>
    public bool FailByTimingOut { get; set; }

    /// <summary>Called as each upload starts: what the account, or a person, does meanwhile.</summary>
    public Func<BackupTarget, string, Task>? OnUpload { get; set; }

    /// <summary>Makes deletes fail, like an account that may add files but not remove them.</summary>
    public bool RefuseDeletes { get; set; }

    /// <summary>The last target it was given — the secrets decrypted.</summary>
    public BackupTarget? LastTarget { get; private set; }

    public void Reset()
    {
        Files.Clear();
        Uploads.Clear();
        Deleted.Clear();
        FailPathContaining = null;
        FailuresLeft = 0;
        FailByTimingOut = false;
        OnUpload = null;
        RefuseDeletes = false;
    }

    public async Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default)
    {
        LastTarget = target;
        if (OnUpload is { } onUpload)
        {
            await onUpload(target, path);
        }

        if (FailPathContaining is { } failing && path.Contains(failing, StringComparison.Ordinal) && FailuresLeft > 0)
        {
            FailuresLeft--;
            throw FailByTimingOut
                ? new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout of 1800 seconds elapsing.", new TimeoutException())
                : new HttpRequestException("The destination was unreachable.");
        }

        var bytes = await File.ReadAllBytesAsync(localFile, cancellationToken);
        Files[path] = bytes;
        Uploads.Enqueue(path);
        return new StoredFile(path, bytes.LongLength);
    }

    public Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default) =>
        Task.FromResult<Stream>(new MemoryStream(Files[remoteId], writable: false));

    public Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default)
    {
        if (RefuseDeletes)
        {
            throw new InvalidOperationException("AccessDenied: this key may not delete.");
        }

        Files.TryRemove(remoteId, out _);
        Deleted.Enqueue(remoteId);
        return Task.CompletedTask;
    }

    public Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default)
    {
        LastTarget = target;
        return Task.FromResult($"{provider} at {target.Folder}");
    }

    public Uri AuthorizeUri(string clientId, Uri redirectUri, string state, string codeChallenge) =>
        new($"https://sign-in.example/authorize?client_id={clientId}&redirect_uri={Uri.EscapeDataString(redirectUri.ToString())}&state={Uri.EscapeDataString(state)}&code_challenge={codeChallenge}");

    /// <summary>The code <c>approved</c> is granted; anything else is refused.</summary>
    public Task<OAuthGrant> RedeemAsync(string clientId, string clientSecret, Uri redirectUri, string code, string codeVerifier, CancellationToken cancellationToken = default) =>
        code == "approved"
            ? Task.FromResult(new OAuthGrant($"refresh-for-{clientId}", "backups@clinic.example"))
            : throw new InvalidOperationException("The account did not grant access: invalid_grant");
}

/// <summary>Writes a small stand-in for each database backup, and remembers what it was asked for.</summary>
public sealed class FakeDatabaseWriter
{
    public ConcurrentQueue<string> Databases { get; } = new();

    public sealed class Bound(FakeDatabaseWriter writer, string folder) : IDatabaseBackupWriter
    {
        public string? Folder => folder;

        public string? Missing => null;

        public async Task BackupAsync(string databaseName, string file, CancellationToken cancellationToken = default)
        {
            writer.Databases.Enqueue(databaseName);
            await File.WriteAllTextAsync(file, $"backup of {databaseName}", cancellationToken);
        }
    }
}
