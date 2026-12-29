using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Amazon.S3.Transfer;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;

namespace MediCore.Infrastructure.Files;

/// <summary>
/// S3, and every service that speaks its API — MinIO, Cloudflare R2, Wasabi — through the AWS SDK
/// (docs/26 §2), the same one the school platform uses. One implementation for all of them: what
/// differs is an address, whether buckets are named in the path, and the region. A refusal comes back
/// as an <see cref="ObjectStorageException"/> that names what is missing — the permission and where,
/// the region, the bucket — rather than the SDK's own words.
/// </summary>
public sealed class S3ObjectStorage(HttpClientFactory? httpClientFactory = null) : IObjectStorage, IDisposable
{
    private readonly ConcurrentDictionary<string, AmazonS3Client> _clients = new(StringComparer.Ordinal);

    public async Task PutAsync(ObjectStorageTarget target, string key, Stream content, string contentType, CancellationToken cancellationToken = default)
    {
        var request = new PutObjectRequest
        {
            BucketName = target.Bucket,
            Key = key,
            InputStream = content,
            AutoCloseStream = false,
            ContentType = contentType,
        };
        if (target.Kind == ObjectStorageKind.AwsS3)
        {
            // AWS encrypts new objects anyway; saying so is harmless there. Some S3-compatible services refuse the header.
            request.ServerSideEncryptionMethod = ServerSideEncryptionMethod.AES256;
        }

        await RunAsync(target, key, "s3:PutObject", () => Client(target).PutObjectAsync(request, cancellationToken));
    }

    public async Task PutFileAsync(ObjectStorageTarget target, string key, string localFile, string contentType, IReadOnlyDictionary<string, string>? metadata = null, CancellationToken cancellationToken = default)
    {
        var request = new TransferUtilityUploadRequest
        {
            BucketName = target.Bucket,
            Key = key,
            FilePath = localFile,
            ContentType = contentType,
        };
        foreach (var (name, value) in metadata ?? new Dictionary<string, string>())
        {
            request.Metadata.Add(name, value);
        }

        if (target.Kind == ObjectStorageKind.AwsS3)
        {
            request.ServerSideEncryptionMethod = ServerSideEncryptionMethod.AES256;
        }

        await RunAsync(target, key, "s3:PutObject", async () =>
        {
            // Parts past 16 MB, each retried on its own.
            using var transfer = new TransferUtility(Client(target));
            await transfer.UploadAsync(request, cancellationToken);
        });
    }

    public async Task<ObjectContent?> GetAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        GetObjectResponse? response = null;
        await RunAsync(target, key, "s3:GetObject", async () =>
        {
            try
            {
                response = await Client(target).GetObjectAsync(target.Bucket, key, cancellationToken);
            }
            catch (AmazonS3Exception ex) when (IsMissingObject(ex))
            {
                response = null;
            }
        });

        return response is null
            ? null
            : new ObjectContent(new ResponseStream(response.ResponseStream, response), response.ContentLength, response.Headers.ContentType);
    }

    public async Task<long?> SizeAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        long? size = null;
        await RunAsync(target, key, "s3:GetObject", async () =>
        {
            try
            {
                size = (await Client(target).GetObjectMetadataAsync(target.Bucket, key, cancellationToken)).ContentLength;
            }
            catch (AmazonS3Exception ex) when (IsMissingObject(ex))
            {
                size = null;
            }
        });

        return size;
    }

    public async Task DeleteAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        await RunAsync(target, key, "s3:DeleteObject", async () =>
        {
            try
            {
                await Client(target).DeleteObjectAsync(target.Bucket, key, cancellationToken);
            }
            catch (AmazonS3Exception ex) when (IsMissingObject(ex))
            {
                // Gone already: nothing to do.
            }
        });
    }

    public void Dispose()
    {
        foreach (var client in _clients.Values)
        {
            client.Dispose();
        }

        _clients.Clear();
    }

    /// <summary>A missing object — not a missing bucket, which is the operator's to hear about.</summary>
    private static bool IsMissingObject(AmazonS3Exception ex) =>
        ex.StatusCode == HttpStatusCode.NotFound && ex.ErrorCode is not "NoSuchBucket";

    private static async Task RunAsync(ObjectStorageTarget target, string key, string permission, Func<Task> action)
    {
        try
        {
            await action();
        }
        catch (AmazonS3Exception ex)
        {
            throw new ObjectStorageException(Explain(ex, target, key, permission), ex.ErrorCode == "AccessDenied" || ex.StatusCode == HttpStatusCode.Forbidden, ex);
        }
        catch (AmazonServiceException ex) when (ex.InnerException is HttpRequestException or TaskCanceledException)
        {
            throw new ObjectStorageException($"{Where(target)} could not be reached: {ex.InnerException.Message}", inner: ex);
        }
        catch (HttpRequestException ex)
        {
            throw new ObjectStorageException($"{Where(target)} could not be reached: {ex.Message}", inner: ex);
        }
    }

    /// <summary>What the service refused, and what would let it.</summary>
    private static string Explain(AmazonS3Exception ex, ObjectStorageTarget target, string key, string permission) => ex.ErrorCode switch
    {
        "NoSuchBucket" => $"There is no bucket named {target.Bucket}{(target.Region is null ? string.Empty : $" in {target.Region}")}.",
        "InvalidAccessKeyId" => "The access key ID is not one the service knows.",
        "SignatureDoesNotMatch" => "The secret access key does not go with the access key ID.",
        "PermanentRedirect" or "AuthorizationHeaderMalformed" or "IllegalLocationConstraintException" =>
            $"The bucket {target.Bucket} is in another region than {target.Region ?? "the one given"}.",
        "AccessDenied" => Denied(target, key, permission),
        _ when ex.StatusCode == HttpStatusCode.Forbidden => Denied(target, key, permission),
        _ => $"{ex.ErrorCode ?? ((int)ex.StatusCode).ToString(System.Globalization.CultureInfo.InvariantCulture)}: {ex.Message}",
    };

    private static string Denied(ObjectStorageTarget target, string key, string permission)
    {
        var folder = key.Contains('/', StringComparison.Ordinal) ? key[..(key.LastIndexOf('/') + 1)] : string.Empty;
        return $"The keys may not do this. They need {permission} on arn:aws:s3:::{target.Bucket}/{folder}*.";
    }

    private static string Where(ObjectStorageTarget target) =>
        target.Kind == ObjectStorageKind.AwsS3 ? "AWS S3" : $"The storage service at {target.ServiceUrl}";

    private AmazonS3Client Client(ObjectStorageTarget target)
    {
        var fingerprint = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{target.Kind}|{target.ServiceUrl}|{target.Region}|{target.ForcePathStyle}|{target.PublicOnly}|{target.KeyId}|{target.Secret}")));
        return _clients.GetOrAdd(fingerprint, _ =>
        {
            var config = new AmazonS3Config();
            if (httpClientFactory is not null)
            {
                config.HttpClientFactory = httpClientFactory;
            }
            else if (target.PublicOnly)
            {
                config.HttpClientFactory = PublicOnlyHttpClientFactory.Instance;
            }

            if (target.Kind == ObjectStorageKind.AwsS3)
            {
                config.RegionEndpoint = RegionEndpoint.GetBySystemName(target.Region ?? "us-east-1");
            }
            else
            {
                config.ServiceURL = target.ServiceUrl;
                config.AuthenticationRegion = target.Region ?? "us-east-1";
                config.ForcePathStyle = target.ForcePathStyle;

                // SDK v4 adds checksum headers some S3-compatible services reject; send them only when required.
                config.RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED;
                config.ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED;
            }

            // No key on AWS: the server's own credentials — its environment, profile, or instance role.
            return target.KeyId is null || target.Secret is null
                ? new AmazonS3Client(config)
                : new AmazonS3Client(new BasicAWSCredentials(target.KeyId, target.Secret), config);
        });
    }

    /// <summary>The object's body, which releases its response when read.</summary>
    private sealed class ResponseStream(Stream inner, IDisposable response) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => inner.Length;

        public override long Position
        {
            get => inner.Position;
            set => throw new NotSupportedException();
        }

        public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => inner.ReadAsync(buffer, cancellationToken);

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => inner.ReadAsync(buffer, offset, count, cancellationToken);

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                inner.Dispose();
                response.Dispose();
            }

            base.Dispose(disposing);
        }
    }
}
