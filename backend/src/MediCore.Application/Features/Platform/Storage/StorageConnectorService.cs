using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform.Storage;

/// <summary>
/// The admin portal's File storage (docs/26 §2): the buckets clinics' files — and by default the
/// platform's backups — are kept in. The first connector becomes the default; making another the
/// default moves where new files go, never where old ones are. Where a connector points is fixed,
/// and it is switched off rather than removed, once any clinic keeps a file on it or backups are there.
/// </summary>
public sealed class StorageConnectorService(
    IPlatformDbContext db,
    IStorageSecrets secrets,
    IObjectStorage objects,
    IStorageConnectors connectors,
    IPlatformAudit audit,
    TimeProvider time)
{
    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<IReadOnlyList<StorageConnectorDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var list = await db.StorageConnectors.AsNoTracking().OrderByDescending(c => c.IsDefault).ThenBy(c => c.Name).ToListAsync(cancellationToken);
        var clinics = await db.StorageConnectorClinics.AsNoTracking()
            .GroupBy(s => s.ConnectorId)
            .Select(g => new { ConnectorId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.ConnectorId, g => g.Count, cancellationToken);
        var backups = await BackupsOnAsync(null, cancellationToken);
        return [.. list.Select(c => ToDto(c, clinics.GetValueOrDefault(c.Id), backups.Contains(c.Id), HasSecret(c)))];
    }

    public async Task<StorageConnectorDto> CreateAsync(SaveStorageConnectorRequest request, CancellationToken cancellationToken = default)
    {
        if (await db.StorageConnectors.AnyAsync(c => c.Name == request.Name.Trim(), cancellationToken))
        {
            throw ValidationFailedException.ForField("name", "Another connector has that name.");
        }

        var connector = new StorageConnector(
            request.Name, request.Kind, ServiceUrl(request), Blank(request.Region), request.Bucket.Trim(), RootFolder(request), request.ForcePathStyle, Now);
        ApplyKeys(connector, request);
        await CheckAsync(connector, cancellationToken);

        // The first one is where files go, until another is made the default.
        if (!await db.StorageConnectors.AnyAsync(c => c.IsDefault, cancellationToken))
        {
            connector.MakeDefault();
        }

        db.StorageConnectors.Add(connector);
        audit.Log(PlatformAuditActions.StorageConnectorCreated, details: new { connector.Name, kind = connector.Kind.ToString(), connector.Bucket, connector.RootFolder, connector.IsDefault });
        await db.SaveChangesAsync(cancellationToken);
        connectors.Forget();
        return ToDto(connector, 0, false, HasSecret(connector));
    }

    public async Task<StorageConnectorDto> UpdateAsync(int id, SaveStorageConnectorRequest request, CancellationToken cancellationToken = default)
    {
        var connector = await ConnectorAsync(id, cancellationToken);
        db.Entry(connector).Property(nameof(StorageConnector.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        if (await db.StorageConnectors.AnyAsync(c => c.Id != id && c.Name == request.Name.Trim(), cancellationToken))
        {
            throw ValidationFailedException.ForField("name", "Another connector has that name.");
        }

        var (clinics, backups) = await UsageAsync(id, cancellationToken);
        var serviceUrl = ServiceUrl(request);
        var rootFolder = RootFolder(request);
        if ((clinics > 0 || backups) && !connector.PointsAt(request.Kind, serviceUrl, request.Bucket.Trim(), rootFolder, request.ForcePathStyle))
        {
            throw ValidationFailedException.ForField(
                "bucket",
                "Files or backups are kept where this connector points, so its service, bucket and folder stay as they are. Add a new connector for another bucket, and make it the default.");
        }

        connector.Rename(request.Name);
        connector.Point(request.Kind, serviceUrl, Blank(request.Region), request.Bucket.Trim(), rootFolder, request.ForcePathStyle);
        ApplyKeys(connector, request);
        await CheckAsync(connector, cancellationToken);
        connector.Touched(Now);
        audit.Log(PlatformAuditActions.StorageConnectorUpdated, details: new { connector.Name, kind = connector.Kind.ToString(), connector.Bucket, connector.RootFolder });
        await db.SaveChangesAsync(cancellationToken);
        connectors.Forget();
        return ToDto(connector, clinics, backups, HasSecret(connector));
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var connector = await ConnectorAsync(id, cancellationToken);
        var (clinics, backups) = await UsageAsync(id, cancellationToken);
        if (clinics > 0 || backups)
        {
            throw new ConflictException(ErrorCodes.InUse, $"Files or backups are kept in “{connector.Name}”. Switch it off instead: it keeps serving them, and takes no new ones.");
        }

        if (connector.IsDefault)
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"“{connector.Name}” is where new files go. Make another connector the default first.");
        }

        db.StorageConnectors.Remove(connector);
        audit.Log(PlatformAuditActions.StorageConnectorDeleted, details: new { connector.Name, connector.Bucket });
        await db.SaveChangesAsync(cancellationToken);
        connectors.Forget();
    }

    /// <summary>New files go here from now on. Old ones stay where they were written.</summary>
    public async Task<StorageConnectorDto> MakeDefaultAsync(int id, CancellationToken cancellationToken = default)
    {
        var connector = await ConnectorAsync(id, cancellationToken);
        if (!connector.IsDefault)
        {
            // One default at a time is a unique index: the old one lets go before the new one takes it.
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            foreach (var previous in await db.StorageConnectors.Where(c => c.IsDefault).ToListAsync(cancellationToken))
            {
                previous.NoLongerDefault();
                previous.Touched(Now);
            }

            await db.SaveChangesAsync(cancellationToken);
            connector.MakeDefault();
            connector.Touched(Now);
            audit.Log(PlatformAuditActions.StorageConnectorMadeDefault, details: new { connector.Name, connector.Bucket });
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            connectors.Forget();
        }

        var (clinics, backups) = await UsageAsync(id, cancellationToken);
        return ToDto(connector, clinics, backups, HasSecret(connector));
    }

    public async Task<StorageConnectorDto> SetEnabledAsync(int id, bool enabled, CancellationToken cancellationToken = default)
    {
        var connector = await ConnectorAsync(id, cancellationToken);
        if (!enabled && connector.IsDefault)
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"“{connector.Name}” is where new files go. Make another connector the default before switching this one off.");
        }

        if (connector.IsEnabled != enabled)
        {
            if (enabled)
            {
                connector.Enable();
            }
            else
            {
                connector.Disable();
            }

            connector.Touched(Now);
            audit.Log(enabled ? PlatformAuditActions.StorageConnectorEnabled : PlatformAuditActions.StorageConnectorDisabled, details: new { connector.Name, connector.Bucket });
            await db.SaveChangesAsync(cancellationToken);
            connectors.Forget();
        }

        var (clinics, backups) = await UsageAsync(id, cancellationToken);
        return ToDto(connector, clinics, backups, HasSecret(connector));
    }

    /// <summary>Writes, reads back and removes a file where clinics' files go. A failure is an answer, not an error; either is kept on the connector.</summary>
    public async Task<StorageTestResultDto> TestAsync(int id, CancellationToken cancellationToken = default)
    {
        var connector = await ConnectorAsync(id, cancellationToken);
        StorageTestResultDto result;
        try
        {
            result = await StorageRules.TestAsync(objects, Target(connector), connector.RootFolder, cancellationToken);
        }
        catch (StorageSecretUnreadableException ex)
        {
            result = new StorageTestResultDto(false, ex.Message);
        }

        connector.Tested(result.Ok, result.Message, Now);
        await db.SaveChangesAsync(cancellationToken);
        return result;
    }

    /// <summary>Saved only once a file written where clinics' files go reads back: a mistyped key never stops a picture being saved.</summary>
    private async Task CheckAsync(StorageConnector connector, CancellationToken cancellationToken)
    {
        var result = await StorageRules.TestAsync(objects, Target(connector), connector.RootFolder, cancellationToken);
        if (!result.Ok)
        {
            throw ValidationFailedException.ForField("bucket", $"Medzivo could not keep a file in this bucket: {result.Message}");
        }

        connector.Tested(true, result.Message, Now);
    }

    private ObjectStorageTarget Target(StorageConnector connector) => new(
        connector.Kind, connector.ServiceUrl, connector.Region, connector.Bucket, connector.ForcePathStyle, connector.KeyId,
        connector.SecretProtected is null ? null : secrets.Unprotect(connector.SecretProtected));

    private void ApplyKeys(StorageConnector connector, SaveStorageConnectorRequest request)
    {
        var keyId = Blank(request.KeyId);
        var secret = Blank(request.Secret);
        if (keyId is not null && secret is null)
        {
            if (!connector.HasSecretFor(keyId))
            {
                throw ValidationFailedException.ForField("secret", "The secret access key that goes with this access key ID.");
            }

            // Kept only if this server can still read it: one saved before the signing key changed
            // (a move to a new server) is asked for again, not failed on.
            if (!HasSecret(connector))
            {
                throw ValidationFailedException.ForField("secret", UnreadableSecret);
            }
        }

        connector.Keys(keyId, secret is null ? null : secrets.Protect(secret), keepSecret: secret is null);
    }

    private const string UnreadableSecret =
        "The saved secret access key cannot be read on this server: it was saved before the signing key changed. Enter it again.";

    /// <summary>A secret is saved only if this server can read it: one saved under another signing key counts as none.</summary>
    private bool HasSecret(StorageConnector connector)
    {
        if (connector.SecretProtected is null)
        {
            return false;
        }

        try
        {
            secrets.Unprotect(connector.SecretProtected);
            return true;
        }
        catch (StorageSecretUnreadableException)
        {
            return false;
        }
    }

    private async Task<(int Clinics, bool Backups)> UsageAsync(int id, CancellationToken cancellationToken)
    {
        var clinics = await db.StorageConnectorClinics.CountAsync(s => s.ConnectorId == id, cancellationToken);
        return (clinics, (await BackupsOnAsync(id, cancellationToken)).Contains(id));
    }

    /// <summary>The connectors backups are kept on, or sent to by a destination.</summary>
    private async Task<HashSet<int>> BackupsOnAsync(int? id, CancellationToken cancellationToken)
    {
        var runs = db.BackupRuns.AsNoTracking().Where(r => r.ConnectorId != null && (id == null || r.ConnectorId == id)).Select(r => r.ConnectorId!.Value);
        var destinations = db.BackupDestinations.AsNoTracking().Where(d => d.ConnectorId != null && (id == null || d.ConnectorId == id)).Select(d => d.ConnectorId!.Value);
        return [.. await runs.Union(destinations).ToListAsync(cancellationToken)];
    }

    private async Task<StorageConnector> ConnectorAsync(int id, CancellationToken cancellationToken) =>
        await db.StorageConnectors.SingleOrDefaultAsync(c => c.Id == id, cancellationToken) ?? throw NotFoundException.For("Storage connector", id);

    private static string? ServiceUrl(SaveStorageConnectorRequest request) =>
        request.Kind == ObjectStorageKind.AwsS3 || string.IsNullOrWhiteSpace(request.ServiceUrl) ? null : StorageFolders.ServiceUrl(request.ServiceUrl);

    private static string RootFolder(SaveStorageConnectorRequest request) =>
        StorageFolders.Normalise(request.RootFolder, StorageConnector.FolderMaxLength) ?? StorageConnector.DefaultRootFolder;

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static StorageConnectorDto ToDto(StorageConnector c, int clinics, bool backups, bool hasSecret) => new(
        c.Id, c.Name, c.Kind, c.ServiceUrl, c.Region, c.Bucket, c.RootFolder, c.ForcePathStyle, c.KeyId, hasSecret,
        c.IsDefault, c.IsEnabled, clinics, clinics > 0 || backups, c.LastTestedAt, c.LastTestOk, c.LastTestMessage, RowVersions.Encode(c.RowVersion));
}
