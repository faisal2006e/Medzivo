using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Application.Features.LetterPads;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Settings;
using MediCore.Application.Features.Settings.Storage;
using MediCore.Domain.Platform;
using MediCore.Domain.Settings;
using MediCore.Infrastructure.Platform;
using MediCore.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Files;

/// <summary>What one clinic's move came to.</summary>
public sealed record FileMoveOutcome(int Moved, int Missing, int Failed, int Left);

/// <summary>
/// Moves a clinic's files from this server's disk to where its files are kept now (docs/26 §4), once
/// storage is set up: patients' photos, signatures, documents, letter-pad pictures and the logo. Each file is copied, then the one
/// column that names it is changed — only if it still names the same file — and only then is the
/// copy on this server removed. An address handed out before the move still works: the media
/// endpoint finds a moved file by its name.
/// </summary>
public sealed partial class LocalFileMover(
    IAppDbContext db,
    ClinicFiles files,
    IClinicFilePlaces places,
    IObjectStorage objects,
    IStorageConnectors connectors,
    SettingsService settings,
    TimeProvider time,
    ILogger<LocalFileMover> logger)
{
    /// <summary>A file left on this server is removed only once it is this old: a younger one may be an upload still being written down.</summary>
    public static readonly TimeSpan LeftoverAge = TimeSpan.FromMinutes(10);

    private const int PageSize = 200;

    /// <summary>How many of this clinic's files are still kept on this server.</summary>
    public Task<int> CountAsync(CancellationToken cancellationToken = default) =>
        ClinicFileCounts.OnServerAsync(db, settings, cancellationToken);

    /// <summary>Moves up to <paramref name="max"/> files; nothing while the clinic's files are still kept on this server.</summary>
    public async Task<FileMoveOutcome> MoveAsync(int max, CancellationToken cancellationToken = default)
    {
        var place = await places.CurrentAsync(cancellationToken);
        if (place.Place == FilePlace.Server)
        {
            return new FileMoveOutcome(0, 0, 0, await CountAsync(cancellationToken));
        }

        var tally = new Tally(max);

        // A page at a time, by id: a file this server does not have never holds up the ones after it.
        // Every branch's files and those of deleted records move too: nothing of theirs is read or shown.
        async Task MoveEachAsync(Func<int, int, Task<List<FileRow>>> read, Func<FileRow, Task<Result>> move)
        {
            for (var after = 0; !tally.Done;)
            {
                var page = await read(after, PageSize);
                foreach (var row in page.TakeWhile(_ => !tally.Done))
                {
                    after = row.Id;
                    tally.Add(await move(row));
                }

                if (page.Count < PageSize)
                {
                    return;
                }
            }
        }

        await MoveEachAsync(
            (after, take) => db.Patients.IgnoreQueryFilters()
                .Where(r => r.Id > after && r.PhotoPath != null && !r.PhotoPath!.StartsWith(FileReference.StoredElsewhere))
                .OrderBy(r => r.Id).Select(r => new FileRow(r.Id, r.PhotoPath!)).Take(take).ToListAsync(cancellationToken),
            row => MoveOneAsync(row.Path, FileVisibility.Private, place, async newReference =>
                await db.Patients.IgnoreQueryFilters().Where(r => r.Id == row.Id && r.PhotoPath == row.Path)
                    .ExecuteUpdateAsync(set => set.SetProperty(r => r.PhotoPath, newReference), cancellationToken) == 1,
                cancellationToken));
        await MoveEachAsync(
            (after, take) => db.Doctors.IgnoreQueryFilters()
                .Where(r => r.Id > after && r.SignaturePath != null && !r.SignaturePath!.StartsWith(FileReference.StoredElsewhere))
                .OrderBy(r => r.Id).Select(r => new FileRow(r.Id, r.SignaturePath!)).Take(take).ToListAsync(cancellationToken),
            row => MoveOneAsync(row.Path, FileVisibility.Private, place, async newReference =>
                await db.Doctors.IgnoreQueryFilters().Where(r => r.Id == row.Id && r.SignaturePath == row.Path)
                    .ExecuteUpdateAsync(set => set.SetProperty(r => r.SignaturePath, newReference), cancellationToken) == 1,
                cancellationToken));
        await MoveEachAsync(
            (after, take) => db.ClinicalDocuments.IgnoreQueryFilters()
                .Where(r => r.Id > after && r.FileReference != null && !r.FileReference!.StartsWith(FileReference.StoredElsewhere))
                .OrderBy(r => r.Id).Select(r => new FileRow(r.Id, r.FileReference!)).Take(take).ToListAsync(cancellationToken),
            row => MoveOneAsync(row.Path, FileVisibility.Private, place, async newReference =>
                await db.ClinicalDocuments.IgnoreQueryFilters().Where(r => r.Id == row.Id && r.FileReference == row.Path)
                    .ExecuteUpdateAsync(set => set.SetProperty(r => r.FileReference, newReference), cancellationToken) == 1,
                cancellationToken));

        foreach (var picture in (await ClinicFileCounts.PadPicturesAsync(db, cancellationToken)).Where(r => !r.StartsWith('_')).TakeWhile(_ => !tally.Done))
        {
            tally.Add(await MoveOneAsync(picture, FileVisibility.Public, place, async newReference =>
            {
                var repointed = 0;
                foreach (var pad in await db.LetterPads.IgnoreQueryFilters().Select(p => new { p.Id, p.Elements }).ToListAsync(cancellationToken))
                {
                    if (LetterPadJson.Pictures(pad.Elements).Contains(picture, StringComparer.Ordinal))
                    {
                        var elements = LetterPadJson.Repoint(pad.Elements, picture, newReference);
                        repointed += await db.LetterPads.IgnoreQueryFilters().Where(p => p.Id == pad.Id && p.Elements == pad.Elements)
                            .ExecuteUpdateAsync(set => set.SetProperty(p => p.Elements, elements), cancellationToken);
                    }
                }

                return repointed > 0;
            }, cancellationToken));
        }

        var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
        if (!tally.Done && business.LogoPath is { } logo && !logo.StartsWith('_'))
        {
            tally.Add(await MoveOneAsync(logo, FileVisibility.Public, place, async newReference =>
            {
                var current = await settings.GetAsync<BusinessSettings>(cancellationToken);
                if (current.LogoPath != logo)
                {
                    return false;
                }

                await settings.ReplaceAsync(current with { LogoPath = newReference }, cancellationToken);
                return true;
            }, cancellationToken));
        }

        var left = await CountAsync(cancellationToken);
        if (left == 0)
        {
            SweepServer();
        }

        return new FileMoveOutcome(tally.Moved, tally.Missing, tally.Failed, left);
    }

    private enum Result
    {
        Moved,
        Missing,
        Changed,
        Failed,
    }

    private sealed record FileRow(int Id, string Path);

    /// <summary>What a look has done so far: done once it has sent <c>max</c> files, or looked at ten times as many.</summary>
    private sealed class Tally(int max)
    {
        private int _looked;

        public int Moved { get; private set; }

        public int Missing { get; private set; }

        public int Failed { get; private set; }

        public bool Done => Moved + Failed >= max || _looked >= max * 10;

        public void Add(Result result)
        {
            _looked++;
            switch (result)
            {
                case Result.Moved:
                    Moved++;
                    break;
                case Result.Missing:
                    Missing++;
                    break;
                case Result.Failed:
                    Failed++;
                    break;
            }
        }
    }

    /// <summary>Copies one file to <paramref name="place"/>, re-points its column, and removes it from this server.</summary>
    private async Task<Result> MoveOneAsync(string value, FileVisibility visibility, FileLocation place, Func<string, Task<bool>> repoint, CancellationToken cancellationToken)
    {
        if (!FileReference.TryParse(value, out var reference) || reference.Place != FilePlace.Server)
        {
            return Result.Missing;
        }

        var moved = reference.MovedTo(place.Place, place.PlaceId);
        var root = files.LocalRoot(visibility);
        var local = LocalFiles.FullPath(root, reference.RelativePath);
        if (local is null || !File.Exists(local))
        {
            // With no folder for the clinic here at all — a disk not attached, a database brought from
            // another server — nothing is decided about files that may yet appear. From a folder that
            // is here, the file is gone: its address shows nothing either way, and named as kept in
            // storage it is not looked for again, so the move can finish.
            if (local is not null && Directory.Exists(root) && await repoint(moved.ToString()))
            {
                LogMissing(logger, value);
            }

            return Result.Missing;
        }

        var key = moved.ObjectKey(place.KeyPrefix, visibility);
        try
        {
            await using (var content = new FileStream(local, FileMode.Open, FileAccess.Read, FileShare.Read, 81_920, useAsync: true))
            {
                await objects.PutAsync(place.Target!, key, content, FileContentTypes.Of(local), cancellationToken);
            }

            if (place.Place == FilePlace.Connector)
            {
                await connectors.RecordClinicAsync(place.PlaceId, cancellationToken);
            }
        }
        catch (Exception ex) when (ex is ObjectStorageException or StorageSecretUnreadableException or IOException or UnauthorizedAccessException)
        {
            LogMoveFailed(logger, value, ex);
            return Result.Failed;
        }

        if (!await repoint(moved.ToString()))
        {
            // Replaced or removed while it was being copied: the copy is no one's.
            try
            {
                await objects.DeleteAsync(place.Target!, key, cancellationToken);
            }
            catch (ObjectStorageException ex)
            {
                LogCopyLeft(logger, key, ex);
            }

            return Result.Changed;
        }

        try
        {
            LocalFiles.Delete(root, reference.RelativePath);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Moved all the same: the sweep takes it once nothing on this server is named.
            LogSweepFailed(logger, local, ex);
        }

        return Result.Moved;
    }

    /// <summary>
    /// With nothing on this server named any more, what is left in the clinic's folders here is left
    /// over — a move stopped between the copy and the removal — and is removed once it is old enough
    /// not to be an upload still being written down, so a backup does not take files kept in storage.
    /// </summary>
    private void SweepServer()
    {
        var before = time.GetUtcNow().UtcDateTime - LeftoverAge;
        foreach (var visibility in new[] { FileVisibility.Public, FileVisibility.Private })
        {
            var root = files.LocalRoot(visibility);
            if (!Directory.Exists(root))
            {
                continue;
            }

            foreach (var leftover in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
            {
                try
                {
                    if (File.GetLastWriteTimeUtc(leftover) < before)
                    {
                        File.Delete(leftover);
                    }
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    LogSweepFailed(logger, leftover, ex);
                }
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The file {Reference} is named but no longer on this server; it is now named as kept in storage, where it is not either")]
    private static partial void LogMissing(ILogger logger, string reference);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The file {Reference} could not be moved to storage; it will be tried again")]
    private static partial void LogMoveFailed(ILogger logger, string reference, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A copy made for a file replaced meanwhile could not be removed from storage: {Key}")]
    private static partial void LogCopyLeft(ILogger logger, string key, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A leftover file on this server could not be removed: {Path}")]
    private static partial void LogSweepFailed(ILogger logger, string path, Exception ex);
}

/// <summary>
/// Every few minutes, moves each clinic's files from this server to its storage (docs/26 §4) — a
/// batch at a time, so a clinic with thousands of pictures does not hold one look for long. Only where
/// Storage:MoveJob is on.
/// </summary>
public sealed partial class FileMoveJob(
    IServiceScopeFactory scopes,
    TimeProvider time,
    IOptions<PlatformOptions> platform,
    IOptions<FileStorageOptions> options,
    ILogger<FileMoveJob> logger) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(5);
    private const int Batch = 200;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.MoveJob)
        {
            return;
        }

        using var timer = new PeriodicTimer(Interval, time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                if (platform.Value.IsMulti)
                {
                    await MoveClinicsAsync(stoppingToken);
                }
                else
                {
                    await MoveClinicAsync(null, stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                LogLookFailed(logger, ex);
            }
        }
    }

    private async Task MoveClinicsAsync(CancellationToken stoppingToken)
    {
        List<TenantInfo> clinics;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(stoppingToken) ?? new PlatformSettings("PKR", 14, 7, null);
            clinics = (await db.Clinics.AsNoTracking().Include(s => s.Plan).Where(s => s.Status != ClinicStatus.Cancelled).ToListAsync(stoppingToken))
                .Select(s => ClinicService.ToTenant(s, s.Plan, settings))
                .ToList();
        }

        foreach (var clinic in clinics)
        {
            try
            {
                await MoveClinicAsync(clinic, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                LogClinicFailed(logger, clinic.Code, ex);
            }
        }
    }

    private async Task MoveClinicAsync(TenantInfo? clinic, CancellationToken stoppingToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        if (clinic is not null)
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().Set(Application.Common.Abstractions.HostKind.Clinic, clinic);
        }

        var outcome = await scope.ServiceProvider.GetRequiredService<LocalFileMover>().MoveAsync(Batch, stoppingToken);
        if (outcome.Moved > 0 || outcome.Failed > 0)
        {
            LogMoved(logger, clinic?.Code ?? "the clinic", outcome.Moved, outcome.Failed, outcome.Left);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Files of {Clinic}: {Moved} moved to storage, {Failed} to try again, {Left} still on this server")]
    private static partial void LogMoved(ILogger logger, string clinic, int moved, int failed, int left);

    [LoggerMessage(Level = LogLevel.Error, Message = "Moving files to storage failed for the clinic {Code}; it will be tried again")]
    private static partial void LogClinicFailed(ILogger logger, string code, Exception ex);

    [LoggerMessage(Level = LogLevel.Error, Message = "A look for files to move to storage failed; it will look again")]
    private static partial void LogLookFailed(ILogger logger, Exception ex);
}
