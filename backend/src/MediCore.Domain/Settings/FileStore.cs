using MediCore.Domain.Common;

namespace MediCore.Domain.Settings;

/// <summary>
/// A clinic's own bucket (docs/26 §5): where its files go instead of MediCore's storage — for data kept
/// in its own account, or an IT department's existing bucket. Set in Settings → Storage. One is in use
/// at a time; one no longer used stays, retired, so the files written to it are still found.
/// </summary>
[Audited(Module = "Settings")]
public class FileStore : Entity<int>, IHasRowVersion
{
    public const int ServiceUrlMaxLength = 300;
    public const int RegionMaxLength = 40;
    public const int BucketMaxLength = 63;
    public const int FolderMaxLength = 100;
    public const int KeyIdMaxLength = 256;
    public const int ProtectedMaxLength = 4096;
    public const int TestMessageMaxLength = 500;

    private FileStore()
    {
    }

    public FileStore(ObjectStorageKind kind, string? serviceUrl, string? region, string bucket, string folder, bool forcePathStyle, DateTime now)
    {
        Point(kind, serviceUrl, region, bucket, folder, forcePathStyle);
        IsActive = true;
        CreatedAt = now;
    }

    public ObjectStorageKind Kind { get; private set; }
    public string? ServiceUrl { get; private set; }
    public string? Region { get; private set; }
    public string Bucket { get; private set; } = null!;

    /// <summary>The folder the clinic's files go under in the bucket; empty for the top of it.</summary>
    public string Folder { get; private set; } = string.Empty;

    public bool ForcePathStyle { get; private set; }

    public string? KeyId { get; private set; }

    [Sensitive]
    public string? SecretProtected { get; private set; }

    /// <summary>New files go here while it is active; there is at most one.</summary>
    public bool IsActive { get; private set; }

    [NotAudited]
    public DateTime? LastTestedAt { get; private set; }

    [NotAudited]
    public bool? LastTestOk { get; private set; }

    [NotAudited]
    public string? LastTestMessage { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public DateTime? RetiredAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    /// <summary>Where it points. The service refuses a change once a file is kept on it.</summary>
    public void Point(ObjectStorageKind kind, string? serviceUrl, string? region, string bucket, string folder, bool forcePathStyle)
    {
        Kind = kind;
        ServiceUrl = kind == ObjectStorageKind.AwsS3 ? null : serviceUrl;
        Region = region;
        Bucket = bucket;
        Folder = folder;
        ForcePathStyle = kind != ObjectStorageKind.AwsS3 && forcePathStyle;
    }

    public bool PointsAt(ObjectStorageKind kind, string? serviceUrl, string bucket, string folder, bool forcePathStyle) =>
        Kind == kind
        && string.Equals(ServiceUrl, kind == ObjectStorageKind.AwsS3 ? null : serviceUrl, StringComparison.OrdinalIgnoreCase)
        && string.Equals(Bucket, bucket, StringComparison.Ordinal)
        && string.Equals(Folder, folder, StringComparison.Ordinal)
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

    public void Tested(bool ok, string message, DateTime now)
    {
        LastTestedAt = now;
        LastTestOk = ok;
        LastTestMessage = message.Length > TestMessageMaxLength ? message[..(TestMessageMaxLength - 1)] + "…" : message;
    }

    /// <summary>No longer takes new files; the ones already in it are still read from it.</summary>
    public void Retire(DateTime now)
    {
        IsActive = false;
        RetiredAt = now;
        UpdatedAt = now;
    }

    public void Touched(DateTime now) => UpdatedAt = now;
}
