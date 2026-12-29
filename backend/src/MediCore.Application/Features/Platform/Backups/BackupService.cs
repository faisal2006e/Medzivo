using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform.Backups;

/// <summary>
/// The admin portal's Backups (docs/25 §6): the schedule and where backups go, the destinations
/// and connecting them, each run and how it went, "Back up now", and a link to download any file.
/// Every change, and every download — a backup holds a clinic's customers and takings — is written to
/// the platform's activity log.
/// </summary>
public sealed class BackupService(
    IPlatformDbContext db,
    IBackupSecrets secrets,
    IEnumerable<IBackupDestinationClient> clients,
    IEnumerable<IBackupOAuthProvider> oauthProviders,
    IDatabaseBackupWriter writer,
    IStorageConnectors connectors,
    IPlatformAudit audit,
    ICurrentPlatformUser current,
    TimeProvider time)
{
    /// <summary>How long a connection may take between leaving for Google or Microsoft and coming back.</summary>
    public static readonly TimeSpan ConnectWindow = TimeSpan.FromMinutes(10);

    /// <summary>How long a download link works.</summary>
    public static readonly TimeSpan DownloadWindow = TimeSpan.FromMinutes(5);

    private const int RecentRuns = 30;

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    // ── The overview ──────────────────────────────────────────────────────

    public async Task<BackupOverviewDto> GetAsync(CancellationToken cancellationToken = default)
    {
        var settings = await SettingsAsync(cancellationToken);
        var destinations = await db.BackupDestinations.AsNoTracking().OrderBy(d => d.Name).ToListAsync(cancellationToken);
        var storage = await ConnectorNamesAsync(cancellationToken);
        var (platformStorage, storageProblem) = await PlatformStorageAsync(cancellationToken);
        var runs =await RunsQuery().OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id).Take(RecentRuns).ToListAsync(cancellationToken);
        var lastSucceeded = await RunsQuery().Where(r => r.Status == BackupRunStatus.Succeeded)
            .OrderByDescending(r => r.FinishedAt).FirstOrDefaultAsync(cancellationToken);
        var names = await UserNamesAsync([.. runs.Select(r => r.RequestedBy), lastSucceeded?.RequestedBy], cancellationToken);

        var now = Now;
        var problem = Problem(settings, destinations, storage, platformStorage, storageProblem);
        var every = BackupSchedule.Every(settings);

        // Overdue: a whole interval has passed since backups were set up — the schedule saved, or else
        // the first run — and nothing has succeeded since the run before last.
        var since = settings.UpdatedAt ?? await db.BackupRuns.AsNoTracking().MinAsync(r => (DateTime?)r.CreatedAt, cancellationToken) ?? now;
        var overdue = settings.Enabled && problem is null
            && BackupSchedule.LatestSlot(now, settings) - every > since
            && (lastSucceeded?.FinishedAt is not { } finished || finished < now - every - TimeSpan.FromHours(2));

        return new BackupOverviewDto(
            ToDto(settings),
            BackupSchedule.Intervals,
            BackupSchedule.TimesUtc(settings),
            settings.Enabled ? BackupSchedule.NextSlot(now, settings) : null,
            problem,
            overdue,
            settings.KeepLocalRuns > 0 ? writer.Folder : null,
            platformStorage,
            lastSucceeded is null ? null : ToDto(lastSucceeded, names),
            [.. destinations.Select(d => ToDto(d, settings, storage))],
            [.. runs.Select(r => ToDto(r, names))]);
    }

    /// <summary>
    /// The platform's own storage, for the overview. Its saved secret is not needed to name it: one
    /// this server cannot read (saved before the signing key changed) is a problem to show, not an error.
    /// </summary>
    private async Task<(PlatformStorageDto? Storage, string? Problem)> PlatformStorageAsync(CancellationToken cancellationToken)
    {
        try
        {
            return await connectors.DefaultAsync(cancellationToken) is { } info
                ? (new PlatformStorageDto(info.Id, info.Name, info.Target.Bucket, BackupFolders.PlatformStorage), null)
                : (null, null);
        }
        catch (StorageSecretUnreadableException)
        {
            var named = await db.StorageConnectors.AsNoTracking()
                .Where(c => c.IsDefault && c.IsEnabled)
                .Select(c => new PlatformStorageDto(c.Id, c.Name, c.Bucket, BackupFolders.PlatformStorage))
                .FirstOrDefaultAsync(cancellationToken);
            return (named, $"The secret access key of the storage “{named?.Name}” cannot be read on this server. Enter it again under File storage.");
        }
    }

    /// <summary>Why backups cannot run as things stand, in a sentence; null when they can.</summary>
    private string? Problem(BackupSettings settings, IReadOnlyList<BackupDestination> destinations, IReadOnlyDictionary<int, ConnectorName> storage, PlatformStorageDto? platformStorage, string? storageProblem)
    {
        if (!settings.Enabled)
        {
            return null;
        }

        if (writer.Missing is { } missing)
        {
            return missing;
        }

        if (settings.DestinationId is not { } id)
        {
            return platformStorage is null
                ? "Backups go to the platform's own storage, and none is set up yet. Add storage under File storage and make it the default, or choose another destination."
                : storageProblem;
        }

        return destinations.FirstOrDefault(d => d.Id == id) switch
        {
            null => "The destination backups go to was deleted. Choose another.",
            { IsReady: false, UsesOAuth: true } d => $"Connect “{d.Name}” to its account before backups can go there.",
            { IsReady: false } d => $"Choose the storage “{d.Name}” sends backups to.",
            { ConnectorId: { } connectorId } d when !storage.TryGetValue(connectorId, out var connector) || !connector.IsEnabled =>
                $"The storage “{d.Name}” sends backups to is switched off.",
            _ => null,
        };
    }

    // ── The schedule ──────────────────────────────────────────────────────

    public async Task<BackupOverviewDto> SaveSettingsAsync(SaveBackupSettingsRequest request, CancellationToken cancellationToken = default)
    {
        var settings = await db.BackupSettings.OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken);
        if (request.DestinationId is { } destinationId && !await db.BackupDestinations.AnyAsync(d => d.Id == destinationId, cancellationToken))
        {
            throw ValidationFailedException.ForField("destinationId", "That destination no longer exists.");
        }

        var before = settings is null ? null : ToDto(settings);
        var firstAt = request.FirstAtUtc.Trim();
        if (settings is null)
        {
            settings = new BackupSettings(request.Enabled, request.EveryHours, firstAt, request.KeepLocalRuns, request.DestinationId);
            db.BackupSettings.Add(settings);
        }
        else
        {
            db.Entry(settings).Property(nameof(BackupSettings.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
            settings.Update(request.Enabled, request.EveryHours, firstAt, request.KeepLocalRuns, request.DestinationId);
        }

        settings.Touched(current.UserId, Now);
        audit.Log(PlatformAuditActions.BackupSettingsUpdated, details: new { before, after = ToDto(settings) });
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(cancellationToken);
    }

    // ── Destinations ──────────────────────────────────────────────────────

    public async Task<BackupDestinationDto> CreateDestinationAsync(SaveBackupDestinationRequest request, CancellationToken cancellationToken = default)
    {
        var folder = BackupFolders.Normalise(request.Folder) ?? BackupFolders.Default;
        var destination = new BackupDestination(request.Name, request.Provider, folder, request.DeleteAfterDays, Now);
        await ApplyAsync(destination, request, cancellationToken);
        db.BackupDestinations.Add(destination);
        audit.Log(PlatformAuditActions.BackupDestinationCreated, details: new { destination.Name, provider = destination.Provider.ToString() });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(destination, await SettingsAsync(cancellationToken), await ConnectorNamesAsync(cancellationToken));
    }

    public async Task<BackupDestinationDto> UpdateDestinationAsync(int id, SaveBackupDestinationRequest request, CancellationToken cancellationToken = default)
    {
        var destination = await DestinationAsync(id, cancellationToken);
        if (request.Provider != destination.Provider)
        {
            throw ValidationFailedException.ForField("provider", "A destination keeps its kind. Add a new one instead.");
        }

        db.Entry(destination).Property(nameof(BackupDestination.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        destination.Rename(request.Name, BackupFolders.Normalise(request.Folder) ?? BackupFolders.Default, request.DeleteAfterDays);
        await ApplyAsync(destination, request, cancellationToken);
        destination.Touched(Now);
        audit.Log(PlatformAuditActions.BackupDestinationUpdated, details: new { destination.Name, provider = destination.Provider.ToString() });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(destination, await SettingsAsync(cancellationToken), await ConnectorNamesAsync(cancellationToken));
    }

    private async Task ApplyAsync(BackupDestination destination, SaveBackupDestinationRequest request, CancellationToken cancellationToken)
    {
        if (destination.Provider == BackupProvider.StorageConnector)
        {
            var connectorId = request.ConnectorId!.Value;
            if (!await db.StorageConnectors.AnyAsync(c => c.Id == connectorId, cancellationToken))
            {
                throw ValidationFailedException.ForField("connectorId", "That storage no longer exists.");
            }

            destination.UseConnector(connectorId);
            destination.Keys(null, null, keepSecret: false);
            return;
        }

        var keyId = Blank(request.KeyId);
        var secret = Blank(request.Secret);
        if (keyId is not null && secret is null && !destination.HasSecretFor(keyId))
        {
            throw ValidationFailedException.ForField("secret", "The OAuth client secret from the app you registered.");
        }

        destination.Keys(keyId, secret is null ? null : secrets.Protect(secret), keepSecret: secret is null);
    }

    public async Task DeleteDestinationAsync(int id, CancellationToken cancellationToken = default)
    {
        var destination = await DestinationAsync(id, cancellationToken);
        var settings = await SettingsAsync(cancellationToken);
        if (settings.DestinationId == id)
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"Backups go to “{destination.Name}”. Choose another destination first.");
        }

        if (await db.BackupRuns.AnyAsync(r => r.DestinationId == id && (r.Status == BackupRunStatus.Queued || r.Status == BackupRunStatus.Running), cancellationToken))
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"A backup to “{destination.Name}” is waiting or running. Try again when it has finished.");
        }

        db.BackupDestinations.Remove(destination);
        audit.Log(PlatformAuditActions.BackupDestinationDeleted, details: new { destination.Name, provider = destination.Provider.ToString() });
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Writes a small file there, reads it back and removes it. A failure is an answer, not an error.</summary>
    public async Task<BackupTestResultDto> TestDestinationAsync(int id, CancellationToken cancellationToken = default)
    {
        var destination = await DestinationAsync(id, cancellationToken);
        if (!destination.IsReady)
        {
            return new BackupTestResultDto(false, destination.UsesOAuth ? "Connect it to its account first." : "Choose its storage first.");
        }

        try
        {
            var target = await TargetForAsync(destination, cancellationToken);
            var where = await Client(destination.Provider).TestAsync(target, cancellationToken);
            await KeepRotatedTokenAsync(db, secrets, target, cancellationToken);
            return new BackupTestResultDto(true, $"Wrote and read back a test file: {where}.");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new BackupTestResultDto(false, BackupErrors.Describe(ex));
        }
    }

    // ── Connecting a Google Drive or a OneDrive ───────────────────────────

    /// <summary>Starts the sign-in: where to send the operator, with a state and a PKCE challenge kept for ten minutes.</summary>
    public async Task<BackupConnectDto> ConnectAsync(int id, Uri redirectUri, CancellationToken cancellationToken = default)
    {
        var destination = await DestinationAsync(id, cancellationToken);
        if (!destination.UsesOAuth)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This storage is reached with its own keys, not a sign-in.");
        }

        if (destination.KeyId is null || destination.SecretProtected is null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "Save the OAuth client ID and secret first.");
        }

        var state = Base64Url(RandomNumberGenerator.GetBytes(32));
        var verifier = Base64Url(RandomNumberGenerator.GetBytes(48));
        var challenge = Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

        destination.BeginConnect(secrets.Hash(state), secrets.Protect(verifier), current.UserId ?? 0, Now + ConnectWindow);
        await db.SaveChangesAsync(cancellationToken);

        // The state names the destination too, so the answer finds its way back without a session.
        var uri = OAuth(destination.Provider).AuthorizeUri(destination.KeyId, redirectUri, $"{destination.Id}.{state}", challenge);
        return new BackupConnectDto(uri.ToString());
    }

    /// <summary>
    /// The account's answer, back from Google or Microsoft. It carries no session — the portal's
    /// token is not sent on a redirect — so the state is what proves it is the sign-in we started:
    /// unguessable, kept only as a hash, for one destination, used once, for ten minutes.
    /// A failure comes back as one of <see cref="BackupConnectErrors"/>; once the state has proved
    /// the sign-in ours, the provider's own words are kept in Activity for whoever started it.
    /// </summary>
    public async Task<(int? DestinationId, string? Error)> CompleteConnectAsync(string? code, string? state, string? error, string? errorDescription, Uri redirectUri, CancellationToken cancellationToken = default)
    {
        if (state is null || state.Split('.', 2) is not [var idPart, var secretPart]
            || !int.TryParse(idPart, NumberStyles.None, CultureInfo.InvariantCulture, out var id))
        {
            return (null, BackupConnectErrors.Invalid);
        }

        var destination = await db.BackupDestinations.SingleOrDefaultAsync(d => d.Id == id, cancellationToken);
        if (destination?.PendingStateHash is null
            || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(destination.PendingStateHash), Encoding.ASCII.GetBytes(secrets.Hash(secretPart))))
        {
            // Nothing is written for a state that proves nothing: anyone can call this address.
            return (null, BackupConnectErrors.Used);
        }

        var verifierProtected = destination.PendingVerifierProtected!;
        var startedBy = destination.PendingUserId;
        // The answer arrives with no session: the entry is written as whoever chose Connect.
        var startedByEmail = startedBy is { } by
            ? await db.PlatformUsers.AsNoTracking().Where(u => u.Id == by).Select(u => u.Email).SingleOrDefaultAsync(cancellationToken)
            : null;
        var expired = destination.PendingExpiresAt < Now;
        destination.ClearPending(); // used once, whatever happens next
        await db.SaveChangesAsync(cancellationToken);

        (string Code, string Reason)? failure = null;
        if (expired)
        {
            failure = (BackupConnectErrors.Expired, "The sign-in took longer than ten minutes.");
        }
        else if (error is not null || code is null)
        {
            failure = error == "access_denied"
                ? (BackupConnectErrors.Denied, "Access was not granted.")
                : (BackupConnectErrors.Incomplete, Clip($"The sign-in did not finish: {error ?? "no code came back"}{(errorDescription is { Length: > 0 } ? $" — {errorDescription}" : string.Empty)}"));
        }
        else
        {
            try
            {
                var grant = await OAuth(destination.Provider).RedeemAsync(
                    destination.KeyId!, secrets.Unprotect(destination.SecretProtected!), redirectUri, code, secrets.Unprotect(verifierProtected), cancellationToken);
                destination.Connected(secrets.Protect(grant.RefreshToken), grant.Account, Now);
                destination.Touched(Now);
                audit.Log(PlatformAuditActions.BackupDestinationConnected, details: new { destination.Name, provider = destination.Provider.ToString(), account = grant.Account }, userId: startedBy, userEmail: startedByEmail);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                failure = (BackupConnectErrors.Refused, Clip(BackupErrors.Describe(ex)));
            }
        }

        if (failure is { } failed)
        {
            audit.Log(PlatformAuditActions.BackupDestinationConnectFailed, details: new { destination.Name, provider = destination.Provider.ToString(), reason = failed.Reason }, userId: startedBy, userEmail: startedByEmail);
        }

        await db.SaveChangesAsync(cancellationToken);
        return (id, failure?.Code);

        static string Clip(string text) => text.Length > 500 ? text[..500] + "…" : text;
    }

    public async Task<BackupDestinationDto> DisconnectAsync(int id, CancellationToken cancellationToken = default)
    {
        var destination = await DestinationAsync(id, cancellationToken);
        destination.Disconnect();
        destination.Touched(Now);
        audit.Log(PlatformAuditActions.BackupDestinationDisconnected, details: new { destination.Name, provider = destination.Provider.ToString() });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(destination, await SettingsAsync(cancellationToken), await ConnectorNamesAsync(cancellationToken));
    }

    // ── Back up now ───────────────────────────────────────────────────────

    /// <summary>Queued for the backup job's next look. A second click while one waits is the same backup.</summary>
    public async Task<BackupRequestedDto> BackUpNowAsync(BackupNowRequest request, CancellationToken cancellationToken = default)
    {
        if (writer.Missing is { } missing)
        {
            throw new ConflictException(ErrorCodes.InvalidState, missing);
        }

        var settings = await SettingsAsync(cancellationToken);
        BackupRun run;
        string where;
        if ((request.DestinationId ?? settings.DestinationId) is { } destinationId)
        {
            var destination = await DestinationAsync(destinationId, cancellationToken);
            if (!destination.IsReady)
            {
                throw new ConflictException(ErrorCodes.InvalidState, destination.UsesOAuth ? $"Connect “{destination.Name}” to its account first." : $"Choose the storage “{destination.Name}” sends backups to.");
            }

            if (destination.ConnectorId is { } connectorId && !await db.StorageConnectors.AnyAsync(c => c.Id == connectorId && c.IsEnabled, cancellationToken))
            {
                throw new ConflictException(ErrorCodes.InvalidState, $"The storage “{destination.Name}” sends backups to is switched off.");
            }

            // The destination checked here is the one it goes to, even if the schedule's changes before it starts.
            run = BackupRun.Requested(current.UserId ?? 0, destination.Id, null, Now);
            where = destination.Name;
        }
        else
        {
            var storage = await connectors.DefaultAsync(cancellationToken)
                ?? throw new ConflictException(ErrorCodes.InvalidState, "Backups go to the platform's own storage, and none is set up yet. Add storage under File storage and make it the default.");
            run = BackupRun.Requested(current.UserId ?? 0, null, storage.Id, Now);
            where = storage.Name;
        }

        if (await db.BackupRuns.AsNoTracking().Where(r => r.Status == BackupRunStatus.Queued).Select(r => (long?)r.Id).FirstOrDefaultAsync(cancellationToken) is { } waiting)
        {
            return new BackupRequestedDto(waiting);
        }

        db.BackupRuns.Add(run);
        audit.Log(PlatformAuditActions.BackupRequested, details: new { destination = where });
        await db.SaveChangesAsync(cancellationToken);
        return new BackupRequestedDto(run.Id);
    }

    public async Task<BackupRunDto> GetRunAsync(long id, CancellationToken cancellationToken = default)
    {
        var run = await RunsQuery().SingleOrDefaultAsync(r => r.Id == id, cancellationToken) ?? throw NotFoundException.For("Backup", id);
        return ToDto(run, await UserNamesAsync([run.RequestedBy], cancellationToken));
    }

    // ── Downloading one file ──────────────────────────────────────────────

    /// <summary>
    /// A link that streams one file for five minutes. It is a link rather than the file itself so
    /// a large backup is not held in the browser's memory first; the link is sealed (AES-GCM), so it
    /// names only that file, cannot be altered, and stops working on its own.
    /// </summary>
    public async Task<BackupDownloadDto> CreateDownloadAsync(long itemId, string linkBase, CancellationToken cancellationToken = default)
    {
        var item = await db.BackupItems.SingleOrDefaultAsync(i => i.Id == itemId, cancellationToken) ?? throw NotFoundException.For("Backup file", itemId);
        if (item.Status != BackupItemStatus.Succeeded || item.RemoteId is null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "Only a file that was backed up can be downloaded.");
        }

        var run = await db.BackupRuns.AsNoTracking().SingleAsync(r => r.Id == item.RunId, cancellationToken);
        if (run.RemovedAt is not null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This backup has been deleted from its destination for being older than it keeps.");
        }

        var expires = Now + DownloadWindow;
        var token = secrets.SealLink(string.Create(CultureInfo.InvariantCulture, $"download|{item.Id}|{current.UserId ?? 0}|{expires.Ticks}"));
        return new BackupDownloadDto($"{linkBase.TrimEnd('/')}/{Base64Url(Encoding.UTF8.GetBytes(token))}", FileNameFor(run, item), (int)DownloadWindow.TotalSeconds);
    }

    /// <summary>
    /// The file a download link names, opened at its destination; null when the link is not one, has
    /// run out, or was made by someone who may no longer sign in. Each use is recorded, as the person
    /// who made the link: the link is followed without a session.
    /// </summary>
    public async Task<(Stream Content, string FileName, long? Length)?> OpenDownloadAsync(string link, CancellationToken cancellationToken = default)
    {
        string? payload;
        try
        {
            payload = secrets.OpenLink(Encoding.UTF8.GetString(FromBase64Url(link)));
        }
        catch (FormatException)
        {
            return null;
        }

        if (payload?.Split('|') is not ["download", var itemPart, var userPart, var expiresPart]
            || !long.TryParse(itemPart, NumberStyles.None, CultureInfo.InvariantCulture, out var itemId)
            || !int.TryParse(userPart, NumberStyles.None, CultureInfo.InvariantCulture, out var userId)
            || !long.TryParse(expiresPart, NumberStyles.None, CultureInfo.InvariantCulture, out var expiresTicks)
            || expiresTicks > DateTime.MaxValue.Ticks
            || new DateTime(expiresTicks, DateTimeKind.Utc) < Now)
        {
            return null;
        }

        var user = await db.PlatformUsers.AsNoTracking()
            .Where(u => u.Id == userId && u.IsActive)
            .Select(u => new { u.Id, u.Email })
            .SingleOrDefaultAsync(cancellationToken);
        var item = await db.BackupItems.SingleOrDefaultAsync(i => i.Id == itemId, cancellationToken);
        var run = item is null ? null : await db.BackupRuns.AsNoTracking().SingleOrDefaultAsync(r => r.Id == item.RunId, cancellationToken);
        var target = run is null ? null : await RunTargetAsync(run, cancellationToken);
        if (user is null || item?.RemoteId is null || run is null || target is null)
        {
            return null;
        }

        var content = await Client(target.Provider).OpenReadAsync(target, item.RemoteId, cancellationToken);
        try
        {
            item.Downloaded(user.Id, Now);
            audit.Log(PlatformAuditActions.BackupDownloaded, details: new { run = run.Id, file = item.Path, clinic = item.ClinicCode }, userId: user.Id, userEmail: user.Email);
            await db.SaveChangesAsync(cancellationToken);
            await KeepRotatedTokenAsync(db, secrets, target, cancellationToken);
        }
        catch
        {
            await content.DisposeAsync();
            throw;
        }

        return (content, FileNameFor(run, item), item.SizeBytes);
    }

    /// <summary>Downloaded, a file keeps its run's time: <c>medicore-2026-09-16-0100Z-demo.dump</c>.</summary>
    private static string FileNameFor(BackupRun run, BackupItem item) =>
        string.Create(CultureInfo.InvariantCulture, $"medicore-{run.NamedAt:yyyy-MM-dd-HHmm}Z-{item.FileName}");

    // ── Shared with the backup job ────────────────────────────────────────

    /// <summary>
    /// A destination with its secrets decrypted — a connector destination with its connector's
    /// bucket. A refresh token the provider rotates meanwhile is held on the target until
    /// <see cref="KeepRotatedTokenAsync"/> writes it.
    /// </summary>
    public static BackupTarget TargetFor(BackupDestination destination, IBackupSecrets secrets, StorageConnectorInfo? connector)
    {
        BackupTarget target = null!;
        target = new BackupTarget
        {
            DestinationId = destination.Id,
            Provider = destination.Provider,
            Folder = destination.Folder,
            Storage = destination.Provider == BackupProvider.StorageConnector ? connector?.Target : null,
            KeyId = destination.KeyId,
            Secret = destination.SecretProtected is null ? null : secrets.Unprotect(destination.SecretProtected),
            RefreshToken = destination.RefreshTokenProtected is null ? null : secrets.Unprotect(destination.RefreshTokenProtected),
            SavedRefreshToken = destination.RefreshTokenProtected,
            RefreshTokenRotated = token => target.RotatedRefreshToken = token,
        };
        return target;
    }

    /// <summary>
    /// Writes a refresh token the provider rotated — on its own, so a destination someone edited in
    /// the meantime is no conflict, and only over the token it replaces: one disconnected or
    /// connected again meanwhile is left as it now is.
    /// </summary>
    public static async Task KeepRotatedTokenAsync(IPlatformDbContext db, IBackupSecrets secrets, BackupTarget target, CancellationToken cancellationToken)
    {
        if (target.RotatedRefreshToken is not { } rotated || target.SavedRefreshToken is not { } saved)
        {
            return;
        }

        var replacement = secrets.Protect(rotated);
        await db.BackupDestinations
            .Where(d => d.Id == target.DestinationId && d.RefreshTokenProtected == saved)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.RefreshTokenProtected, replacement), cancellationToken);
        target.SavedRefreshToken = replacement;
        target.RotatedRefreshToken = null;
    }

    /// <summary>The platform's own storage: the connector's bucket, under <paramref name="folder"/>.</summary>
    public static BackupTarget TargetForStorage(StorageConnectorInfo connector, string folder) => new()
    {
        DestinationId = 0,
        Provider = BackupProvider.StorageConnector,
        Folder = folder,
        Storage = connector.Target,
    };

    /// <summary>A destination ready to use — refused, with why, when its connector is gone or switched off.</summary>
    private async Task<BackupTarget> TargetForAsync(BackupDestination destination, CancellationToken cancellationToken)
    {
        StorageConnectorInfo? connector = null;
        if (destination.Provider == BackupProvider.StorageConnector)
        {
            connector = await connectors.GetAsync(destination.ConnectorId!.Value, cancellationToken)
                ?? throw new InvalidOperationException($"The storage “{destination.Name}” sends backups to has been removed.");
            if (!connector.IsEnabled)
            {
                throw new InvalidOperationException($"The storage “{connector.Name}” is switched off.");
            }
        }

        return TargetFor(destination, secrets, connector);
    }

    /// <summary>Where a run's files are: the connector they were written to, or its Google Drive or OneDrive; null when that is gone.</summary>
    private async Task<BackupTarget?> RunTargetAsync(BackupRun run, CancellationToken cancellationToken)
    {
        if (run.Provider == BackupProvider.StorageConnector)
        {
            return run.ConnectorId is { } connectorId && await connectors.GetAsync(connectorId, cancellationToken) is { } connector
                ? TargetForStorage(connector, BackupFolders.PlatformStorage)
                : null;
        }

        return run.DestinationId is { } destinationId && await db.BackupDestinations.AsNoTracking().SingleOrDefaultAsync(d => d.Id == destinationId, cancellationToken) is { } destination
            ? TargetFor(destination, secrets, null)
            : null;
    }

    private async Task<Dictionary<int, ConnectorName>> ConnectorNamesAsync(CancellationToken cancellationToken) =>
        await db.StorageConnectors.AsNoTracking()
            .Select(c => new ConnectorName(c.Id, c.Name, c.Bucket, c.IsEnabled))
            .ToDictionaryAsync(c => c.Id, cancellationToken);

    private IBackupDestinationClient Client(BackupProvider provider) =>
        clients.FirstOrDefault(c => c.Provider == provider) ?? throw new InvalidOperationException($"No client for {provider}.");

    private IBackupOAuthProvider OAuth(BackupProvider provider) =>
        oauthProviders.FirstOrDefault(p => p.Provider == provider) ?? throw new InvalidOperationException($"No sign-in for {provider}.");

    private async Task<BackupSettings> SettingsAsync(CancellationToken cancellationToken) =>
        await db.BackupSettings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken)
        ?? BackupSettings.Default();

    private async Task<BackupDestination> DestinationAsync(int id, CancellationToken cancellationToken) =>
        await db.BackupDestinations.SingleOrDefaultAsync(d => d.Id == id, cancellationToken) ?? throw NotFoundException.For("Backup destination", id);

    private IQueryable<BackupRun> RunsQuery() => db.BackupRuns.AsNoTracking().Include(r => r.Items);

    private async Task<Dictionary<int, string>> UserNamesAsync(IEnumerable<int?> ids, CancellationToken cancellationToken)
    {
        var wanted = ids.OfType<int>().Distinct().ToList();
        return wanted.Count == 0
            ? []
            : await db.PlatformUsers.AsNoTracking().Where(u => wanted.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, cancellationToken);
    }

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    internal static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] FromBase64Url(string value)
    {
        var padded = value.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(padded.PadRight(padded.Length + ((4 - (padded.Length % 4)) % 4), '='));
    }

    private static BackupSettingsDto ToDto(BackupSettings settings) => new(
        settings.Enabled, settings.EveryHours, settings.FirstAtUtc, settings.KeepLocalRuns, settings.DestinationId, settings.UpdatedAt,
        settings.RowVersion.Length == 0 ? null : RowVersions.Encode(settings.RowVersion));

    private static BackupDestinationDto ToDto(BackupDestination d, BackupSettings settings, IReadOnlyDictionary<int, ConnectorName> storage)
    {
        var connector = d.ConnectorId is { } connectorId ? storage.GetValueOrDefault(connectorId) : null;
        return new(
            d.Id, d.Name, d.Provider, d.Folder, d.DeleteAfterDays, d.ConnectorId, connector?.Name, connector?.Bucket, d.KeyId, d.SecretProtected is not null,
            d.Account, d.ConnectedAt, d.IsReady && (d.Provider != BackupProvider.StorageConnector || connector?.IsEnabled == true), settings.DestinationId == d.Id, RowVersions.Encode(d.RowVersion));
    }

    private sealed record ConnectorName(int Id, string Name, string Bucket, bool IsEnabled);

    private static BackupRunDto ToDto(BackupRun r, IReadOnlyDictionary<int, string> names) => new(
        r.Id, r.Trigger, r.SlotAt, r.Status, r.Attempts, r.CreatedAt, r.StartedAt, r.FinishedAt, r.DestinationId, r.DestinationName, r.Provider,
        r.Prefix, r.TotalBytes, r.Error, r.RequestedBy is { } by ? names.GetValueOrDefault(by) : null, r.RemovedAt,
        [.. r.Items.OrderBy(i => i.Kind == BackupItemKind.PlatformDatabase ? 0 : 1).ThenBy(i => i.ClinicCode).ThenBy(i => i.Kind)
            .Select(i => new BackupItemDto(i.Id, i.Kind, i.ClinicCode, i.Status, i.Path, i.SizeBytes, i.Sha256, i.Error, i.FinishedAt, i.LastDownloadedAt))]);
}

/// <summary>
/// Why connecting an account did not finish, as the portal's address carries it back
/// (<c>/backups?connectError=denied</c>). Codes, not words: the portal says each in its own language,
/// and a link cannot make it say anything else.
/// </summary>
public static class BackupConnectErrors
{
    /// <summary>The answer came back without a state this server could read.</summary>
    public const string Invalid = "invalid";

    /// <summary>The state was already used, or was never started here.</summary>
    public const string Used = "used";

    /// <summary>More than ten minutes passed between Connect and the answer.</summary>
    public const string Expired = "expired";

    /// <summary>The account holder did not grant access.</summary>
    public const string Denied = "denied";

    /// <summary>The provider ended the sign-in with an error of its own.</summary>
    public const string Incomplete = "incomplete";

    /// <summary>The provider would not exchange the code: usually the client ID or secret.</summary>
    public const string Refused = "refused";
}

/// <summary>A failure, in words an operator can act on.</summary>
public static class BackupErrors
{
    public static string Describe(Exception ex) => ex switch
    {
        BackupSecretUnreadableException => ex.Message,
        HttpRequestException { StatusCode: { } status } => $"The destination answered {(int)status} {status}: {ex.Message}",
        OperationCanceledException => "The destination did not answer in time.",
        _ => ex.Message.Length > 900 ? ex.Message[..900] + "…" : ex.Message,
    };
}
