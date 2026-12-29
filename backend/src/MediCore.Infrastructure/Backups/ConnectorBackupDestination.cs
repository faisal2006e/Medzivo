using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform.Backups;
using MediCore.Domain.Platform;

namespace MediCore.Infrastructure.Backups;

/// <summary>
/// Backups to a storage connector's bucket (docs/25 §4.1) — the platform's own storage, by default
/// under <c>backups/</c> in the default connector's bucket, or another connector. The bytes go through
/// the same S3 client as the clinics' files: in parts past 16 MB, then checked with a HEAD for the bytes
/// the bucket holds.
/// <para>
/// A key without <c>s3:DeleteObject</c> on <c>backups/</c> is the recommended one: whoever steals it
/// can add files, not wipe the backups. The connection test tolerates that, and retention is left to
/// the bucket's own lifecycle rule.
/// </para>
/// </summary>
public sealed class ConnectorBackupDestination(IObjectStorage objects) : IBackupDestinationClient
{
    public BackupProvider Provider => BackupProvider.StorageConnector;

    public async Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default)
    {
        var storage = Storage(target);
        await objects.PutFileAsync(storage, path, localFile, "application/octet-stream", new Dictionary<string, string> { ["sha256"] = sha256 }, cancellationToken);
        var size = await objects.SizeAsync(storage, path, cancellationToken)
            ?? throw new InvalidOperationException($"The bucket {storage.Bucket} has nothing at {path} after the upload.");
        return new StoredFile(path, size);
    }

    public async Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default) =>
        (await objects.GetAsync(Storage(target), remoteId, cancellationToken))?.Content
        ?? throw new FileNotFoundException($"The bucket no longer holds {remoteId}.");

    public Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default) =>
        objects.DeleteAsync(Storage(target), remoteId, cancellationToken);

    /// <summary>Writes a small file under the destination's folder, reads it back, and removes it if the key may.</summary>
    public async Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default)
    {
        var storage = Storage(target);
        var key = $"{target.Folder}/.medicore-test-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(4))}.txt";
        var body = Encoding.UTF8.GetBytes("Medzivo checked it can write backups here.\n");
        using (var content = new MemoryStream(body))
        {
            await objects.PutAsync(storage, key, content, "text/plain", cancellationToken);
        }

        var stored = await objects.SizeAsync(storage, key, cancellationToken);
        if (stored != body.Length)
        {
            throw new InvalidOperationException($"The bucket holds {stored?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "none"} bytes of the test file rather than {body.Length}.");
        }

        try
        {
            await objects.DeleteAsync(storage, key, cancellationToken);
            return $"{storage.Bucket}/{target.Folder}, and removed it again";
        }
        catch (ObjectStorageException ex) when (ex.AccessDenied)
        {
            return $"{storage.Bucket}/{target.Folder}. The key may not delete, as recommended, so {key} stays until the bucket's lifecycle rule removes it";
        }
    }

    private static ObjectStorageTarget Storage(BackupTarget target) =>
        target.Storage ?? throw new InvalidOperationException("This destination has no storage.");
}
