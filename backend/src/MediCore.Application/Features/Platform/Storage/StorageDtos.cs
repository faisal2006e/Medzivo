using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using FluentValidation;

namespace MediCore.Application.Features.Platform.Storage;

/// <summary>A storage connector as the portal shows it: never the secret, only whether one is saved.</summary>
public sealed record StorageConnectorDto(
    int Id,
    string Name,
    ObjectStorageKind Kind,
    string? ServiceUrl,
    string? Region,
    string Bucket,
    string RootFolder,
    bool ForcePathStyle,
    string? KeyId,
    bool HasSecret,
    bool IsDefault,
    bool IsEnabled,
    int Clinics,
    bool InUse,
    DateTime? LastTestedAt,
    bool? LastTestOk,
    string? LastTestMessage,
    string RowVersion);

/// <summary>A connector to save. <see cref="Secret"/> null keeps the saved one, for the same key id.</summary>
public sealed record SaveStorageConnectorRequest(
    string Name,
    ObjectStorageKind Kind,
    string? ServiceUrl,
    string? Region,
    string Bucket,
    string? RootFolder,
    bool ForcePathStyle,
    string? KeyId,
    string? Secret,
    string? RowVersion);

public sealed record StorageTestResultDto(bool Ok, string Message);

public sealed class SaveStorageConnectorRequestValidator : AbstractValidator<SaveStorageConnectorRequest>
{
    public SaveStorageConnectorRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(StorageConnector.NameMaxLength);
        RuleFor(x => x.Kind).IsInEnum();
        StorageRules.Bucket(RuleFor(x => x.Bucket));
        // Never the top of the bucket: a clinic's folder must not meet backups/ or anything else kept beside it.
        RuleFor(x => x.RootFolder).Must(folder => StorageFolders.Normalise(folder, StorageConnector.FolderMaxLength) is { Length: > 0 })
            .WithMessage("A folder for the clinics, such as customers: letters, digits, hyphens, underscores, dots and slashes.");
        RuleFor(x => x.KeyId).MaximumLength(StorageConnector.KeyIdMaxLength);
        RuleFor(x => x.Secret).MaximumLength(1024);

        When(x => x.Kind == ObjectStorageKind.AwsS3, () =>
        {
            RuleFor(x => x.Region).Must(region => string.IsNullOrWhiteSpace(region) || StorageRules.AwsRegion().IsMatch(region.Trim()))
                .WithMessage("An AWS region such as eu-west-2.");
        });

        When(x => x.Kind == ObjectStorageKind.S3Compatible, () =>
        {
            StorageRules.ServiceUrl(RuleFor(x => x.ServiceUrl));
            RuleFor(x => x.Region).Must(region => string.IsNullOrWhiteSpace(region) || StorageRules.AnyRegion().IsMatch(region.Trim()))
                .WithMessage("A region the service uses, such as us-east-1, or auto; leave it empty if it has none.");
            RuleFor(x => x.KeyId).NotEmpty().WithMessage("The access key the service gave for this bucket.");
        });
    }
}

/// <summary>The rules every bucket form shares: the platform's connectors and a clinic's own storage.</summary>
public static partial class StorageRules
{
    public static void Bucket<T>(IRuleBuilder<T, string> rule) => rule
        .NotEmpty().WithMessage("The bucket's name, as the service shows it.")
        .Must(bucket => bucket is null || BucketName().IsMatch(bucket.Trim()))
        .WithMessage("3–63 lowercase letters, digits, dots and hyphens, as S3 names buckets.");

    public static void ServiceUrl<T>(IRuleBuilder<T, string?> rule) => rule
        .NotEmpty().WithMessage("The service's address, such as https://minio.example.com or http://10.0.0.5:9000.")
        .MaximumLength(StorageConnector.ServiceUrlMaxLength)
        .Must(url => url is null || StorageFolders.ServiceUrl(url) is not null)
        .WithMessage("An http:// or https:// address with nothing after the host and port.");

    [GeneratedRegex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")]
    public static partial Regex BucketName();

    [GeneratedRegex("^[a-z]{2}(-[a-z]+)+-[0-9]$")]
    public static partial Regex AwsRegion();

    [GeneratedRegex("^[A-Za-z0-9-]{1,40}$")]
    public static partial Regex AnyRegion();

    /// <summary>
    /// Writes a small file where a clinic's picture would go, reads it back, and removes it (docs/26 §2):
    /// proof the keys will do what the clinic's files need. A key that may not delete still works — a
    /// replaced picture is only left behind — and is said so.
    /// </summary>
    public static async Task<StorageTestResultDto> TestAsync(IObjectStorage objects, ObjectStorageTarget target, string prefix, CancellationToken cancellationToken)
    {
        var folder = $"{(prefix.Length == 0 ? string.Empty : prefix + "/")}.medicore-check-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(4))}";
        var key = $"{folder}/media/check.txt";
        var body = Encoding.UTF8.GetBytes("Medzivo checked it can keep a clinic's files here.\n");
        try
        {
            using (var content = new MemoryStream(body))
            {
                await objects.PutAsync(target, key, content, "text/plain", cancellationToken);
            }

            var read = await objects.GetAsync(target, key, cancellationToken)
                ?? throw new ObjectStorageException($"The bucket did not hand back {key} after it was written.");
            await using (read.Content)
            {
                using var copy = new MemoryStream();
                await read.Content.CopyToAsync(copy, cancellationToken);
                if (!copy.ToArray().AsSpan().SequenceEqual(body))
                {
                    return new StorageTestResultDto(false, "The bucket handed back different bytes from those written.");
                }
            }

            try
            {
                await objects.DeleteAsync(target, key, cancellationToken);
                return new StorageTestResultDto(true, $"Wrote, read back and removed a file in {target.Describe()}, under {folder}/.");
            }
            catch (ObjectStorageException ex) when (ex.AccessDenied)
            {
                return new StorageTestResultDto(true, $"Wrote and read back a file in {target.Describe()}, but the keys may not delete: a replaced or removed picture will stay in the bucket. {ex.Message}");
            }
        }
        catch (Exception ex) when (ex is ObjectStorageException or StorageSecretUnreadableException)
        {
            return new StorageTestResultDto(false, ex.Message);
        }
    }
}

/// <summary>Folders and addresses, written one way.</summary>
public static partial class StorageFolders
{
    public const string Message = "A folder such as customers — letters, digits, hyphens, underscores, dots and slashes — or nothing for the top of the bucket.";

    /// <summary><c> /customers/ </c> becomes <c>customers</c>; empty stays empty; null when it is not a folder.</summary>
    public static string? Normalise(string? folder, int maxLength)
    {
        var trimmed = (folder ?? string.Empty).Trim().Trim('/');
        if (trimmed.Length == 0)
        {
            return string.Empty;
        }

        return trimmed.Length <= maxLength
               && FolderPattern().IsMatch(trimmed)
               && !trimmed.Split('/').Any(part => part is "." or "..")
            ? trimmed
            : null;
    }

    /// <summary><c>https://minio.example.com/</c> becomes <c>https://minio.example.com</c>; null when not an http(s) address of a host alone.</summary>
    public static string? ServiceUrl(string url) =>
        Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
        && uri.AbsolutePath is "/" or ""
        && uri.Query.Length == 0
        && uri.Fragment.Length == 0
        && uri.UserInfo.Length == 0
            ? uri.GetLeftPart(UriPartial.Authority)
            : null;

    [GeneratedRegex("^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$")]
    private static partial Regex FolderPattern();
}
