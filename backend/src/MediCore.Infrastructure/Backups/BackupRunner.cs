using System.Security.Cryptography;
using System.Text.RegularExpressions;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Backups;

/// <summary>What one look of the backup job came to, for its log.</summary>
public sealed record BackupTickOutcome(long RunId, string Result, string? Detail);

/// <summary>
/// Makes the estate's backups (docs/25 §2): the one due on the schedule, a failed one again after a
/// pause, and "Back up now" when asked.
/// <para>
/// A run is claimed before anything is written — an update that only one process can win — so two
/// nodes never make the same backup. Then, item by item: pg_dump writes the database (or the
/// clinic's files are zipped), the file is read back, uploaded, and the destination is checked to
/// hold every byte. Progress is saved after each item, so a run stopped part-way keeps what it made
/// and a retry redoes only the rest. No transaction is held open while a backup or an upload runs.
/// </para>
/// <para>
/// While it works, a run says it is alive every minute — in the middle of one long item too — so a
/// run whose process ended is told apart from one that is only slow. A process that finds its run
/// given up, or taken again, lets go without writing another word to it.
/// </para>
/// </summary>
public sealed partial class BackupRunner(
    IPlatformDbContext db,
    IBackupSecrets secrets,
    IEnumerable<IBackupDestinationClient> clients,
    IDatabaseBackupWriter writer,
    IClinicFilesArchiver files,
    IStorageConnectors connectors,
    IServiceScopeFactory scopes,
    IOptions<Application.Features.Platform.PlatformOptions> platform,
    TimeProvider time,
    ILogger<BackupRunner> logger)
{
    /// <summary>How often a run in progress says it is alive.</summary>
    public static readonly TimeSpan HeartbeatEvery = TimeSpan.FromMinutes(1);

    /// <summary>A run that has not said so for this long was stopped part-way: its process ended.</summary>
    public static readonly TimeSpan StaleAfter = TimeSpan.FromMinutes(10);

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>One look: a stopped run given up, the one due now, one to try again, one asked for.</summary>
    public async Task<IReadOnlyList<BackupTickOutcome>> TickAsync(CancellationToken cancellationToken = default)
    {
        var outcomes = new List<BackupTickOutcome>();
        await AbandonStaleAsync(cancellationToken);

        // Not set up on this server: the portal says why, and nothing is recorded as failing.
        if (writer.Missing is not null)
        {
            return outcomes;
        }

        // Due only when there is somewhere to go: a destination chosen, or the platform's own storage set up.
        var settings = await SettingsAsync(cancellationToken);
        if (settings.Enabled
            && (settings.DestinationId is not null || await connectors.DefaultAsync(cancellationToken) is not null)
            && await DueAsync(settings, cancellationToken) is { } due)
        {
            outcomes.Add(await RunAsync(due, cancellationToken));
        }

        var asked = await db.BackupRuns.AsNoTracking()
            .Where(r => r.Status == BackupRunStatus.Queued)
            .OrderBy(r => r.CreatedAt).ThenBy(r => r.Id)
            .Select(r => (long?)r.Id)
            .FirstOrDefaultAsync(cancellationToken);
        if (asked is { } id)
        {
            outcomes.Add(await RunAsync(id, cancellationToken));
        }

        return outcomes;
    }

    /// <summary>
    /// The scheduled run to make now: the latest slot's, made here if no process has made it yet
    /// (the slot is unique, so a second insert fails), or a failed one whose pause is over.
    /// </summary>
    private async Task<long?> DueAsync(BackupSettings settings, CancellationToken cancellationToken)
    {
        var now = Now;
        var slot = BackupSchedule.LatestSlot(now, settings);
        var row = await db.BackupRuns.AsNoTracking()
            .Where(r => r.SlotAt == slot)
            .Select(r => new { r.Id, r.Status, r.Attempts, r.FinishedAt })
            .SingleOrDefaultAsync(cancellationToken);

        if (row is null)
        {
            var run = BackupRun.Scheduled(slot, now);
            db.BackupRuns.Add(run);
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                return run.Id;
            }
            catch (DbUpdateException)
            {
                // Another node made it first: it is theirs to run.
                return null;
            }
            finally
            {
                // Let go of it either way: the claim changes the row in the database, not here.
                db.BackupRuns.Entry(run).State = EntityState.Detached;
            }
        }

        return row.Status == BackupRunStatus.Failed
               && row.Attempts < BackupSchedule.Attempts
               && (row.FinishedAt is null || row.FinishedAt < now - BackupSchedule.RetryAfter)
            ? row.Id
            : null;
    }

    private async Task<BackupTickOutcome> RunAsync(long id, CancellationToken cancellationToken)
    {
        if (!await ClaimAsync(id, cancellationToken))
        {
            return new BackupTickOutcome(id, "taken", null);
        }

        // Nothing a run before this one left behind — rows, a destination as it was hours ago — comes
        // into this one; the settings and the destination are read as they are now.
        db.ChangeTracker.Clear();
        var settings = await SettingsAsync(cancellationToken);
        var run = await db.BackupRuns.Include(r => r.Items).SingleAsync(r => r.Id == id, cancellationToken);
        BackupDestination? destination;
        BackupTarget target;
        try
        {
            (destination, target) = await PlaceAsync(run, settings, cancellationToken);
            if (run.Items.Count == 0)
            {
                await AddItemsAsync(run, cancellationToken);
            }

            run.Progressed(Now);
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            await GiveUpAsync(run.Id, run.Attempts, BackupErrors.Describe(ex));
            LogRunFailed(logger, run.Id, ex);
            return new BackupTickOutcome(run.Id, "failed", BackupErrors.Describe(ex));
        }

        var client = clients.First(c => c.Provider == target.Provider);
        var folder = Path.Combine(writer.Folder!, RunFolder(run));
        using var lost = new CancellationTokenSource();
        using var work = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, lost.Token);
        using var beating = new CancellationTokenSource();
        var heartbeat = HeartbeatAsync(run.Id, run.Attempts, lost, beating.Token);
        try
        {
            foreach (var item in run.Items.Where(i => i.Status != BackupItemStatus.Succeeded).ToList())
            {
                await BackUpItemAsync(run, item, client, target, folder, work.Token);
                if (!await StillOursAsync(run, lost))
                {
                    return Lost(run);
                }

                // Each item's outcome is kept as it comes: a run stopped part-way keeps what it made.
                run.Progressed(Now);
                await db.SaveChangesAsync(CancellationToken.None);
                await KeepRotatedTokenAsync(target);
            }

            if (!await StillOursAsync(run, lost))
            {
                return Lost(run);
            }

            run.Finish(Now);
            await db.SaveChangesAsync(CancellationToken.None);
        }
        catch (OperationCanceledException) when (lost.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            return Lost(run);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Shutting down: said so now, so its retry need not wait for the run to look stopped.
            await GiveUpAsync(run.Id, run.Attempts, "Stopped part-way: the server was shutting down.");
            throw;
        }
        catch (Exception ex)
        {
            // Whatever else went wrong — the database, most likely — the run is given up, never left running.
            await GiveUpAsync(run.Id, run.Attempts, BackupErrors.Describe(ex));
            LogRunStopped(logger, run.Id, ex);
            return new BackupTickOutcome(run.Id, "failed", BackupErrors.Describe(ex));
        }
        finally
        {
            await beating.CancelAsync();
            await heartbeat;
        }

        KeepLocal(settings.KeepLocalRuns, folder);

        // The platform's own storage keeps what its bucket's lifecycle rule keeps; a destination may ask for fewer.
        if (run.Status == BackupRunStatus.Succeeded && destination is { DeleteAfterDays: > 0 })
        {
            await PruneAsync(destination, client, target, cancellationToken);
            await KeepRotatedTokenAsync(target);
        }

        return new BackupTickOutcome(run.Id, run.Status == BackupRunStatus.Succeeded ? "succeeded" : "failed", run.Status == BackupRunStatus.Succeeded ? run.Prefix : run.Error);
    }

    /// <summary>
    /// Where a run goes, and names it there the first time it starts: the destination or connector it
    /// was already written to — a retry never splits a run — else the destination the settings name,
    /// else the platform's own storage, under <c>backups/</c> in the default connector's bucket.
    /// </summary>
    private async Task<(BackupDestination? Destination, BackupTarget Target)> PlaceAsync(BackupRun run, BackupSettings settings, CancellationToken cancellationToken)
    {
        if (run.DestinationId is null && run.ConnectorId is { } connectorId)
        {
            var connector = await connectors.GetAsync(connectorId, cancellationToken)
                ?? throw new InvalidOperationException("The storage this backup was going to has been removed.");
            if (!connector.IsEnabled)
            {
                throw new InvalidOperationException($"The storage “{connector.Name}” is switched off.");
            }

            run.TargetStorage(connector.Id, connector.Name, BackupSchedule.PrefixFor(BackupFolders.PlatformStorage, run.NamedAt, run.Trigger));
            return (null, BackupService.TargetForStorage(connector, BackupFolders.PlatformStorage));
        }

        if ((run.DestinationId ?? settings.DestinationId) is { } destinationId)
        {
            var destination = await db.BackupDestinations.AsNoTracking().SingleOrDefaultAsync(d => d.Id == destinationId, cancellationToken)
                ?? throw new InvalidOperationException("The destination this backup was going to has been deleted.");
            if (!destination.IsReady)
            {
                throw new InvalidOperationException(destination.UsesOAuth
                    ? $"“{destination.Name}” is not connected to its account."
                    : $"“{destination.Name}” has no storage.");
            }

            StorageConnectorInfo? connector = null;
            if (destination.Provider == BackupProvider.StorageConnector)
            {
                connector = await connectors.GetAsync(run.ConnectorId ?? destination.ConnectorId!.Value, cancellationToken)
                    ?? throw new InvalidOperationException($"The storage “{destination.Name}” sends backups to has been removed.");
                if (!connector.IsEnabled)
                {
                    throw new InvalidOperationException($"The storage “{connector.Name}” is switched off.");
                }
            }

            run.Target(destination, BackupSchedule.PrefixFor(destination.Folder, run.NamedAt, run.Trigger));
            return (destination, BackupService.TargetFor(destination, secrets, connector));
        }

        var platformStorage = await connectors.DefaultAsync(cancellationToken)
            ?? throw new InvalidOperationException("Backups go to the platform's own storage, and none is set up. Add storage under File storage and make it the default.");
        run.TargetStorage(platformStorage.Id, platformStorage.Name, BackupSchedule.PrefixFor(BackupFolders.PlatformStorage, run.NamedAt, run.Trigger));
        return (null, BackupService.TargetForStorage(platformStorage, BackupFolders.PlatformStorage));
    }

    /// <summary>Takes a queued run, or a failed one with attempts left; false when another process has it.</summary>
    private async Task<bool> ClaimAsync(long id, CancellationToken cancellationToken)
    {
        var now = Now;
        var claimed = await db.BackupRuns
            .Where(r => r.Id == id
                        && (r.Status == BackupRunStatus.Queued
                            || (r.Status == BackupRunStatus.Failed && r.Trigger == BackupTrigger.Schedule && r.Attempts < BackupSchedule.Attempts)))
            .ExecuteUpdateAsync(
                set => set
                    .SetProperty(r => r.Status, BackupRunStatus.Running)
                    .SetProperty(r => r.Attempts, r => r.Attempts + 1)
                    .SetProperty(r => r.StartedAt, now)
                    .SetProperty(r => r.LastProgressAt, now)
                    .SetProperty(r => r.FinishedAt, (DateTime?)null)
                    .SetProperty(r => r.Error, (string?)null),
                cancellationToken);
        return claimed == 1;
    }

    /// <summary>
    /// Says the run is alive every minute until the work is done, on a connection of its own. When
    /// the run is no longer this attempt's — given up as stopped, perhaps taken again — the work is
    /// called off.
    /// </summary>
    private async Task HeartbeatAsync(long runId, int attempt, CancellationTokenSource lost, CancellationToken stop)
    {
        try
        {
            using var timer = new PeriodicTimer(HeartbeatEvery, time);
            while (await timer.WaitForNextTickAsync(stop))
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var beat = scope.ServiceProvider.GetRequiredService<IPlatformDbContext>();
                    var now = Now;
                    var alive = await beat.BackupRuns
                        .Where(r => r.Id == runId && r.Status == BackupRunStatus.Running && r.Attempts == attempt)
                        .ExecuteUpdateAsync(set => set.SetProperty(r => r.LastProgressAt, now), stop);
                    if (alive == 0)
                    {
                        await lost.CancelAsync();
                        return;
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    // The database did not answer this time; the next beat tries again.
                    LogHeartbeatFailed(logger, runId, ex);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The work is done, or the server is stopping.
        }
    }

    /// <summary>Whether this attempt still holds the run: not given up as stopped, nor taken again.</summary>
    private async Task<bool> StillOursAsync(BackupRun run, CancellationTokenSource lost)
    {
        if (lost.IsCancellationRequested)
        {
            return false;
        }

        var (id, attempt) = (run.Id, run.Attempts);
        return await db.BackupRuns.AsNoTracking()
            .AnyAsync(r => r.Id == id && r.Status == BackupRunStatus.Running && r.Attempts == attempt, CancellationToken.None);
    }

    private BackupTickOutcome Lost(BackupRun run)
    {
        LogRunLost(logger, run.Id);
        return new BackupTickOutcome(run.Id, "lost", "It was given up as stopped while it ran; this process let go of it.");
    }

    /// <summary>Marks this attempt failed with why — written on its own, whatever else this context holds.</summary>
    private async Task GiveUpAsync(long id, int attempt, string reason)
    {
        var error = reason.Length > BackupRun.ErrorMaxLength ? reason[..(BackupRun.ErrorMaxLength - 1)] + "…" : reason;
        try
        {
            var now = Now;
            await db.BackupRuns
                .Where(r => r.Id == id && r.Status == BackupRunStatus.Running && r.Attempts == attempt)
                .ExecuteUpdateAsync(
                    set => set
                        .SetProperty(r => r.Status, BackupRunStatus.Failed)
                        .SetProperty(r => r.FinishedAt, now)
                        .SetProperty(r => r.Error, error),
                    CancellationToken.None);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The database is out of reach too: once it answers, the run is given up as stopped.
            LogGiveUpFailed(logger, id, ex);
        }
    }

    /// <summary>What the run holds: the platform database, then each open clinic's database and files.</summary>
    private async Task AddItemsAsync(BackupRun run, CancellationToken cancellationToken)
    {
        if (platform.Value.IsMulti && db.Database.GetDbConnection().Database is { Length: > 0 } platformDatabase)
        {
            run.AddItem(BackupItemKind.PlatformDatabase, null, null, platformDatabase);
        }

        // A cancelled clinic is kept, not backed up; a suspended one still has records worth keeping.
        var clinics = await db.Clinics.AsNoTracking()
            .Where(s => s.Status != ClinicStatus.Cancelled)
            .OrderBy(s => s.Code)
            .Select(s => new { s.Id, s.Code, s.DatabaseName })
            .ToListAsync(cancellationToken);
        foreach (var clinic in clinics)
        {
            run.AddItem(BackupItemKind.ClinicDatabase, clinic.Id, clinic.Code, clinic.DatabaseName);

            // A clinic's files kept in storage are the bucket's to keep (docs/26 §7); a backup takes the ones still here.
            if (files.HasFiles(clinic.Code))
            {
                run.AddItem(BackupItemKind.ClinicFiles, clinic.Id, clinic.Code, null);
            }
        }
    }

    private async Task BackUpItemAsync(BackupRun run, BackupItem item, IBackupDestinationClient client, BackupTarget target, string folder, CancellationToken cancellationToken)
    {
        var path = BackupSchedule.PathFor(run.Prefix!, item);
        var local = Path.Combine(folder, Path.GetRelativePath(run.Prefix!, path));
        var partial = local + ".partial";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(local)!);
            TryDelete(partial);
            TryDelete(local);

            if (item.Kind == BackupItemKind.ClinicFiles)
            {
                await files.ArchiveAsync(item.ClinicCode!, partial, cancellationToken);
            }
            else
            {
                // pg_dump writes this file, and pg_restore reads it back.
                await writer.BackupAsync(item.DatabaseName!, partial, cancellationToken);
            }

            File.Move(partial, local, overwrite: true);
            var size = new FileInfo(local).Length;
            var sha256 = await Sha256Async(local, cancellationToken);

            var stored = await client.UploadAsync(target, path, local, sha256, cancellationToken);
            if (stored.SizeBytes != size)
            {
                throw new InvalidOperationException($"The destination holds {stored.SizeBytes:N0} bytes of it rather than {size:N0}.");
            }

            item.Succeed(path, stored.RemoteId, size, sha256, Now);
            LogItemDone(logger, run.Id, path, size);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            // A request that timed out is this item's failure too; only this run being called off is not.
            TryDelete(partial);
            item.Fail(BackupErrors.Describe(ex), Now);
            LogItemFailed(logger, run.Id, item.Describe(), ex);
        }
    }

    /// <summary>Runs whose process ended — they have not said they are alive for a while: failed, with why.</summary>
    private async Task AbandonStaleAsync(CancellationToken cancellationToken)
    {
        var now = Now;
        var before = now - StaleAfter;
        await db.BackupRuns
            .Where(r => r.Status == BackupRunStatus.Running && (r.LastProgressAt ?? r.StartedAt) < before)
            .ExecuteUpdateAsync(
                set => set
                    .SetProperty(r => r.Status, BackupRunStatus.Failed)
                    .SetProperty(r => r.FinishedAt, now)
                    .SetProperty(r => r.Error, "Stopped part-way: the server making it stopped, or lost the database, before it finished."),
                cancellationToken);
    }

    /// <summary>
    /// Deletes this destination's runs older than it keeps. Never the newest good backup, however
    /// old: a month of failures must not also cost the last one that worked. A destination that may
    /// not delete — an S3 key without the right, by design — is left to its own lifecycle rule.
    /// </summary>
    private async Task PruneAsync(BackupDestination destination, IBackupDestinationClient client, BackupTarget target, CancellationToken cancellationToken)
    {
        var cutoff = Now - TimeSpan.FromDays(destination.DeleteAfterDays);
        var newestGood = await db.BackupRuns.AsNoTracking()
            .Where(r => r.DestinationId == destination.Id && r.Status == BackupRunStatus.Succeeded)
            .OrderByDescending(r => r.FinishedAt)
            .Select(r => (long?)r.Id)
            .FirstOrDefaultAsync(cancellationToken);

        var old = await db.BackupRuns.Include(r => r.Items)
            .Where(r => r.DestinationId == destination.Id
                        && r.RemovedAt == null
                        && r.Status != BackupRunStatus.Queued
                        && r.Status != BackupRunStatus.Running
                        && r.FinishedAt < cutoff
                        && r.Id != newestGood)
            .OrderBy(r => r.FinishedAt)
            .Take(50)
            .ToListAsync(cancellationToken);

        foreach (var run in old)
        {
            try
            {
                foreach (var item in run.Items.Where(i => i.RemoteId is not null))
                {
                    await client.DeleteAsync(target, item.RemoteId!, cancellationToken);
                }

                run.Removed(Now);
                await db.SaveChangesAsync(CancellationToken.None);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                LogPruneFailed(logger, run.Id, destination.Name, ex);
                return;
            }
        }
    }

    /// <summary>A refresh token the provider rotated, written back; a failure to is only logged — the old one still works a while.</summary>
    private async Task KeepRotatedTokenAsync(BackupTarget target)
    {
        try
        {
            await BackupService.KeepRotatedTokenAsync(db, secrets, target, CancellationToken.None);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogRotationNotKept(logger, target.DestinationId, ex);
        }
    }

    /// <summary>
    /// The newest runs' files stay on this server for a quick restore; older ones go. Only folders
    /// named as runs are touched: anything else someone keeps in the backup folder stays.
    /// </summary>
    private void KeepLocal(int keep, string thisRun)
    {
        try
        {
            var root = new DirectoryInfo(writer.Folder!);
            if (!root.Exists)
            {
                return;
            }

            var runs = root.GetDirectories()
                .Where(d => RunFolderName().IsMatch(d.Name))
                .OrderByDescending(d => d.Name, StringComparer.Ordinal)
                .ToList();
            foreach (var old in runs.Skip(Math.Max(keep, 0)))
            {
                old.Delete(recursive: true);
            }

            if (keep == 0 && Directory.Exists(thisRun))
            {
                Directory.Delete(thisRun, recursive: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // In use, or not this process's to remove: the next run tidies it.
            LogTidyFailed(logger, ex);
        }
    }

    private async Task<BackupSettings> SettingsAsync(CancellationToken cancellationToken) =>
        await db.BackupSettings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? BackupSettings.Default();

    /// <summary>A run's folder on this server, named so they sort oldest first: <c>2026-09-16-0100Z</c>.</summary>
    private static string RunFolder(BackupRun run) => Path.GetFileName(run.Prefix!);

    private static async Task<string> Sha256Async(string file, CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        return Convert.ToHexStringLower(await SHA256.HashDataAsync(stream, cancellationToken));
    }

    private static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // In use, or not ours: harmless, and overwritten next time.
        }
    }

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}-\d{4}Z(-manual)?$")]
    private static partial Regex RunFolderName();

    [LoggerMessage(Level = LogLevel.Information, Message = "Backup {RunId}: {Path} ({Bytes} bytes)")]
    private static partial void LogItemDone(ILogger logger, long runId, string path, long bytes);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Backup {RunId}: {Item} was not backed up")]
    private static partial void LogItemFailed(ILogger logger, long runId, string item, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Backup {RunId} could not start")]
    private static partial void LogRunFailed(ILogger logger, long runId, Exception ex);

    [LoggerMessage(Level = LogLevel.Error, Message = "Backup {RunId} stopped part-way and was given up")]
    private static partial void LogRunStopped(ILogger logger, long runId, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Backup {RunId} was given up as stopped while this process was making it; this process let go")]
    private static partial void LogRunLost(ILogger logger, long runId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Backup {RunId} could not say it is still running")]
    private static partial void LogHeartbeatFailed(ILogger logger, long runId, Exception ex);

    [LoggerMessage(Level = LogLevel.Error, Message = "Backup {RunId} could not be marked failed; it will be given up as stopped")]
    private static partial void LogGiveUpFailed(ILogger logger, long runId, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A refresh token destination {DestinationId}'s provider rotated was not kept; the old one still works for now")]
    private static partial void LogRotationNotKept(ILogger logger, int destinationId, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Old backup {RunId} could not be deleted from {Destination}; it is left there")]
    private static partial void LogPruneFailed(ILogger logger, long runId, string destination, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Old backup files on this server could not all be removed")]
    private static partial void LogTidyFailed(ILogger logger, Exception ex);
}
