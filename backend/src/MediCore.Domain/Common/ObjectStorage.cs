namespace MediCore.Domain.Common;

/// <summary>What a bucket is kept by (docs/26 §2): AWS itself, or a service that speaks its API.</summary>
public enum ObjectStorageKind : byte
{
    /// <summary>Amazon S3: the region decides the address.</summary>
    AwsS3 = 0,

    /// <summary>MinIO, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces…: an address of its own.</summary>
    S3Compatible = 1,
}
