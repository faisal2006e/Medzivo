using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/*
 * MediCore's file storage (docs/26): the buckets clinics' files are kept in, and by default the
 * platform's backups (docs/25).
 */

/// <summary>
/// A bucket the platform keeps clinics' files in (docs/26 §2), set in the admin portal: AWS S3, or MinIO
/// or any service that speaks S3. One bucket for every clinic, each in a folder under
/// <see cref="RootFolder"/> — <c>medicore-prod/customers/demo/media/products/…</c> — beside whatever
/// else the operator keeps there (<c>backups/</c>). The default one takes new files; where a connector
/// points is fixed once any clinic keeps a file on it, and one in use is switched off, never removed.
/// </summary>
public class StorageConnector : Entity<int>, IHasRowVersion
{
    public const int NameMaxLength = 80;
    public const int ServiceUrlMaxLength = 300;
    public const int RegionMaxLength = 40;
    public const int BucketMaxLength = 63;
    public const int FolderMaxLength = 100;
    public const int KeyIdMaxLength = 256;
    public const int ProtectedMaxLength = 4096;
    public const int TestMessageMaxLength = 500;
    public const string DefaultRootFolder = "customers";

    private StorageConnector()
    {
    }

    public StorageConnector(string name, ObjectStorageKind kind, string? serviceUrl, string? region, string bucket, string rootFolder, bool forcePathStyle, DateTime now)
    {
        Rename(name);
        Point(kind, serviceUrl, region, bucket, rootFolder, forcePathStyle);
        IsEnabled = true;
        CreatedAt = now;
    }

    public string Name { get; private set; } = null!;
    public ObjectStorageKind Kind { get; private set; }

    /// <summary>The service's address, for anything but AWS (whose region decides it): <c>https://minio.example.com</c>.</summary>
    public string? ServiceUrl { get; private set; }

    public string? Region { get; private set; }
    public string Bucket { get; private set; } = null!;

    /// <summary>The folder every clinic's own folder is made under; empty puts clinics at the top of the bucket.</summary>
    public string RootFolder { get; private set; } = DefaultRootFolder;

    /// <summary>Buckets addressed by path (<c>host/bucket/key</c>), as MinIO usually wants, rather than by host.</summary>
    public bool ForcePathStyle { get; private set; }

    /// <summary>The access key id; null on AWS means the server's own credentials (environment, profile, role).</summary>
    public string? KeyId { get; private set; }

    /// <summary>The secret access key, encrypted.</summary>
    [Sensitive]
    public string? SecretProtected { get; private set; }

    /// <summary>New files go to the default connector; there is at most one.</summary>
    public bool IsDefault { get; private set; }

    /// <summary>A connector switched off takes no new files, and still serves the ones already on it.</summary>
    public bool IsEnabled { get; private set; }

    public DateTime? LastTestedAt { get; private set; }
    public bool? LastTestOk { get; private set; }
    public string? LastTestMessage { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Rename(string name) => Name = name.Trim();

    /// <summary>Where it points. The service refuses a change once anything is kept on it.</summary>
    public void Point(ObjectStorageKind kind, string? serviceUrl, string? region, string bucket, string rootFolder, bool forcePathStyle)
    {
        Kind = kind;
        ServiceUrl = kind == ObjectStorageKind.AwsS3 ? null : serviceUrl;
        Region = region;
        Bucket = bucket;
        RootFolder = rootFolder;
        ForcePathStyle = kind != ObjectStorageKind.AwsS3 && forcePathStyle;
    }

    /// <summary>Whether it already points at this place — a save that changes only the name, region or keys.</summary>
    public bool PointsAt(ObjectStorageKind kind, string? serviceUrl, string bucket, string rootFolder, bool forcePathStyle) =>
        Kind == kind
        && string.Equals(ServiceUrl, kind == ObjectStorageKind.AwsS3 ? null : serviceUrl, StringComparison.OrdinalIgnoreCase)
        && string.Equals(Bucket, bucket, StringComparison.Ordinal)
        && string.Equals(RootFolder, rootFolder, StringComparison.Ordinal)
        && ForcePathStyle == (kind != ObjectStorageKind.AwsS3 && forcePathStyle);

    /// <summary>The key id and secret. A null secret with <paramref name="keepSecret"/> keeps the one saved — for the same key id only.</summary>
    public void Keys(string? keyId, string? protectedSecret, bool keepSecret)
    {
        if (!string.Equals(keyId, KeyId, StringComparison.Ordinal))
        {
            keepSecret = false;
        }

        KeyId = keyId;
        if (keyId is null)
        {
            SecretProtected = null;
        }
        else if (!keepSecret)
        {
            SecretProtected = protectedSecret;
        }
    }

    public bool HasSecretFor(string keyId) => SecretProtected is not null && string.Equals(KeyId, keyId, StringComparison.Ordinal);

    public void MakeDefault()
    {
        IsDefault = true;
        IsEnabled = true;
    }

    public void NoLongerDefault() => IsDefault = false;

    public void Enable() => IsEnabled = true;

    public void Disable() => IsEnabled = false;

    public void Tested(bool ok, string message, DateTime now)
    {
        LastTestedAt = now;
        LastTestOk = ok;
        LastTestMessage = message.Length > TestMessageMaxLength ? message[..(TestMessageMaxLength - 1)] + "…" : message;
    }

    public void Touched(DateTime now) => UpdatedAt = now;
}

/// <summary>
/// A clinic keeps files on a connector — written the first time it stores one there. It is what makes a
/// connector "in use": where it points is then fixed, and it can be switched off but not removed.
/// </summary>
public class StorageConnectorClinic : Entity<long>
{
    private StorageConnectorClinic()
    {
    }

    public StorageConnectorClinic(int connectorId, int clinicId, DateTime now)
    {
        ConnectorId = connectorId;
        ClinicId = clinicId;
        FirstUsedAt = now;
    }

    public int ConnectorId { get; private set; }
    public int ClinicId { get; private set; }
    public DateTime FirstUsedAt { get; private set; }
}
