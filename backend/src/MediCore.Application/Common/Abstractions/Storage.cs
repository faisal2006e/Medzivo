using MediCore.Application.Common.Files;
using MediCore.Domain.Common;

namespace MediCore.Application.Common.Abstractions;

/// <summary>
/// A bucket and how to reach it, with its secret decrypted (docs/26 §2). Lives only as long as one
/// operation; never logged, never returned to anyone. <see cref="PublicOnly"/> is set for a clinic's own
/// bucket in a shared installation: its address was typed by a customer, so it is reached only at
/// public addresses — never this server, its network, or a cloud's metadata service (docs/26 §6).
/// </summary>
public sealed record ObjectStorageTarget(
    ObjectStorageKind Kind,
    string? ServiceUrl,
    string? Region,
    string Bucket,
    bool ForcePathStyle,
    string? KeyId,
    string? Secret,
    bool PublicOnly = false)
{
    /// <summary>For people: <c>medicore-prod on AWS S3</c>, <c>files on https://minio.example.com</c>. No keys.</summary>
    public string Describe() => Kind == ObjectStorageKind.AwsS3
        ? $"{Bucket} on AWS S3{(Region is null ? string.Empty : $" ({Region})")}"
        : $"{Bucket} on {ServiceUrl}";

    public override string ToString() => Describe();
}

/// <summary>An object's content as the bucket hands it back.</summary>
public sealed record ObjectContent(Stream Content, long? Length, string? ContentType);

/// <summary>
/// S3, or anything that speaks its API: MinIO, R2, Wasabi (docs/26 §2). One implementation for all,
/// since what differs is configuration — an address, path-style buckets, a region.
/// </summary>
public interface IObjectStorage
{
    Task PutAsync(ObjectStorageTarget target, string key, Stream content, string contentType, CancellationToken cancellationToken = default);

    /// <summary>A file from disk, in parts past 16 MB — a backup; <paramref name="metadata"/> travels with it.</summary>
    Task PutFileAsync(ObjectStorageTarget target, string key, string localFile, string contentType, IReadOnlyDictionary<string, string>? metadata = null, CancellationToken cancellationToken = default);

    /// <summary>The object; null when there is none at <paramref name="key"/>.</summary>
    Task<ObjectContent?> GetAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default);

    /// <summary>The bytes the bucket holds at <paramref name="key"/>; null when there is nothing there.</summary>
    Task<long?> SizeAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default);

    /// <summary>Removes it; nothing there already is not an error.</summary>
    Task DeleteAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default);
}

/// <summary>What a bucket refused, in words someone can act on: the permission, the region, the bucket that is not there.</summary>
public sealed class ObjectStorageException(string message, bool accessDenied = false, Exception? inner = null) : Exception(message, inner)
{
    /// <summary>The keys may not do it — for a delete, not a failure of the whole operation.</summary>
    public bool AccessDenied { get; } = accessDenied;
}

/// <summary>Storage secrets encrypted at rest (AES-256-GCM, a key derived from the signing key, a label of its own).</summary>
public interface IStorageSecrets
{
    string Protect(string secret);

    /// <summary>Decrypts; throws <see cref="StorageSecretUnreadableException"/> when the key it was encrypted with has changed.</summary>
    string Unprotect(string protectedSecret);
}

public sealed class StorageSecretUnreadableException(string message, Exception inner) : Exception(message, inner);

/// <summary>A storage connector as the rest of the platform uses it: where it points, its secret decrypted.</summary>
public sealed record StorageConnectorInfo(int Id, string Name, bool IsEnabled, bool IsDefault, string RootFolder, ObjectStorageTarget Target);

/// <summary>The platform's storage connectors, read from the platform database and kept briefly (docs/26 §2).</summary>
public interface IStorageConnectors
{
    /// <summary>The connector new files go to; null with none set up, switched off, or with one clinic per installation.</summary>
    Task<StorageConnectorInfo?> DefaultAsync(CancellationToken cancellationToken = default);

    Task<StorageConnectorInfo?> GetAsync(int id, CancellationToken cancellationToken = default);

    /// <summary>Notes that the current clinic keeps files on the connector, the first time it does.</summary>
    Task RecordClinicAsync(int connectorId, CancellationToken cancellationToken = default);

    /// <summary>Forgets what it read, after a connector changes.</summary>
    void Forget();
}

/// <summary>A place files are kept, ready to use: the bucket and the folder a clinic's keys start with.</summary>
public sealed record FileLocation(FilePlace Place, int PlaceId, string Label, ObjectStorageTarget? Target, string KeyPrefix);

/// <summary>Where the current clinic's files are, and where its new ones go (docs/26 §3).</summary>
public interface IClinicFilePlaces
{
    /// <summary>Its own bucket in use; else the platform's default connector; else this server.</summary>
    Task<FileLocation> CurrentAsync(CancellationToken cancellationToken = default);

    /// <summary>The place a kept file was written to; null when that place is gone.</summary>
    Task<FileLocation?> ResolveAsync(FileReference reference, CancellationToken cancellationToken = default);

    /// <summary>Forgets what it read, after the clinic's storage changes.</summary>
    void Forget();
}
