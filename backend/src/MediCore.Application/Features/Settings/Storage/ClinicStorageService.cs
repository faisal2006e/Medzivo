using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Application.Common.Models;
using MediCore.Application.Features.LetterPads;
using MediCore.Application.Features.Platform.Storage;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using FluentValidation;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Settings.Storage;

/// <summary>The clinic's own bucket as Settings → Storage shows it: never the secret, only whether one is saved.</summary>
public sealed record FileStoreDto(
    int Id,
    ObjectStorageKind Kind,
    string? ServiceUrl,
    string? Region,
    string Bucket,
    string Folder,
    bool ForcePathStyle,
    string? KeyId,
    bool HasSecret,
    int Files,
    DateTime? LastTestedAt,
    bool? LastTestOk,
    string? LastTestMessage,
    string RowVersion);

/// <summary>
/// Where the clinic's files are kept (docs/26 §5): <c>server</c> (no storage set up anywhere),
/// <c>platform</c> (MediCore's storage, in the clinic's own folder) or <c>own</c> (the clinic's own bucket).
/// </summary>
public sealed record ClinicStorageDto(
    string Place,
    string? PlatformName,
    string? PlatformLocation,
    FileStoreDto? Own,
    int FilesOnServer);

/// <summary>The clinic's own bucket to use. <see cref="Secret"/> null keeps the saved one, for the same key id.</summary>
public sealed record SaveFileStoreRequest(
    ObjectStorageKind Kind,
    string? ServiceUrl,
    string? Region,
    string Bucket,
    string? Folder,
    bool ForcePathStyle,
    string? KeyId,
    string? Secret,
    string? RowVersion);

public sealed class SaveFileStoreRequestValidator : AbstractValidator<SaveFileStoreRequest>
{
    public SaveFileStoreRequestValidator()
    {
        RuleFor(x => x.Kind).IsInEnum();
        StorageRules.Bucket(RuleFor(x => x.Bucket));
        RuleFor(x => x.Folder).Must(folder => StorageFolders.Normalise(folder, FileStore.FolderMaxLength) is not null)
            .WithMessage(StorageFolders.Message);
        RuleFor(x => x.KeyId).MaximumLength(FileStore.KeyIdMaxLength);
        RuleFor(x => x.Secret).MaximumLength(1024);

        When(x => x.Kind == ObjectStorageKind.AwsS3, () =>
        {
            RuleFor(x => x.Region).Must(region => string.IsNullOrWhiteSpace(region) || StorageRules.AwsRegion().IsMatch(region.Trim()))
                .WithMessage("An AWS region such as eu-west-2.");

            // A clinic's own bucket always has keys: this server's own AWS credentials are MediCore's, not the clinic's.
            RuleFor(x => x.KeyId).NotEmpty().WithMessage("The access key for your bucket.");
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

/// <summary>
/// Settings → Storage (docs/26 §5): where the clinic's files are kept, and the clinic's own bucket
/// instead of MediCore's storage — checked before it is used, so a mistyped key never stops a
/// picture being saved. Stopping hands new files back to MediCore's storage; the files already in
/// the clinic's bucket stay there and are still found.
/// </summary>
public sealed class ClinicStorageService(
    IAppDbContext db,
    IStorageSecrets secrets,
    IObjectStorage objects,
    IStorageConnectors connectors,
    IClinicFilePlaces places,
    ITenantContext tenant,
    SettingsService settings,
    TimeProvider time)
{
    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<ClinicStorageDto> GetAsync(CancellationToken cancellationToken = default)
    {
        var own = await db.FileStores.AsNoTracking().SingleOrDefaultAsync(s => s.IsActive, cancellationToken);
        StorageConnectorInfo? platform;
        var platformUnreadable = false;
        try
        {
            platform = tenant.Clinic is null ? null : await connectors.DefaultAsync(cancellationToken);
        }
        catch (StorageSecretUnreadableException)
        {
            // MediCore's storage is set up, but its secret needs entering again in the admin portal:
            // the clinic's files are still MediCore's to keep, so the page says so rather than failing.
            platform = null;
            platformUnreadable = true;
        }

        var place = own is not null ? "own" : platform is not null || platformUnreadable ? "platform" : "server";
        return new ClinicStorageDto(
            place,
            platform?.Name,
            platform is null ? null : $"{platform.Target.Bucket}/{platform.RootFolder}/{tenant.Clinic!.Code}",
            own is null ? null : ToDto(own, await ClinicFileCounts.OnStoreAsync(db, settings, own.Id, cancellationToken), HasSecret(own)),
            await ClinicFileCounts.OnServerAsync(db, settings, cancellationToken));
    }

    /// <summary>Uses the clinic's own bucket — once a file written there reads back. Where it points is fixed once files are in it.</summary>
    public async Task<ClinicStorageDto> SaveAsync(SaveFileStoreRequest request, CancellationToken cancellationToken = default)
    {
        var serviceUrl = request.Kind == ObjectStorageKind.AwsS3 ? null : StorageFolders.ServiceUrl(request.ServiceUrl!);
        if (tenant.IsMultiTenant && serviceUrl is not null && !serviceUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            // Keys and files travel to it over the internet: never in the clear.
            throw ValidationFailedException.ForField("serviceUrl", "Your storage service's https:// address, reachable on the internet.");
        }

        var folder = StorageFolders.Normalise(request.Folder, FileStore.FolderMaxLength) ?? string.Empty;
        var bucket = request.Bucket.Trim();
        var region = string.IsNullOrWhiteSpace(request.Region) ? null : request.Region.Trim();

        var store = await db.FileStores.SingleOrDefaultAsync(s => s.IsActive, cancellationToken);
        if (store is null)
        {
            store = new FileStore(request.Kind, serviceUrl, region, bucket, folder, request.ForcePathStyle, Now);
            db.FileStores.Add(store);
        }
        else
        {
            db.Entry(store).Property(nameof(FileStore.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
            if (!store.PointsAt(request.Kind, serviceUrl, bucket, folder, request.ForcePathStyle)
                && await ClinicFileCounts.OnStoreAsync(db, settings, store.Id, cancellationToken) > 0)
            {
                throw ValidationFailedException.ForField(
                    "bucket",
                    "Files are kept in this bucket, so where it points stays as it is. To use another bucket, stop using this one first, then set up the new one.");
            }

            store.Point(request.Kind, serviceUrl, region, bucket, folder, request.ForcePathStyle);
            store.Touched(Now);
        }

        var keyId = string.IsNullOrWhiteSpace(request.KeyId) ? null : request.KeyId.Trim();
        var secret = string.IsNullOrWhiteSpace(request.Secret) ? null : request.Secret.Trim();
        if (keyId is not null && secret is null && !store.HasSecretFor(keyId))
        {
            throw ValidationFailedException.ForField("secret", "The secret access key that goes with this access key ID.");
        }

        if (keyId is not null && secret is null && !HasSecret(store))
        {
            // Saved before the signing key changed (a move to a new server): asked for again, not failed on.
            throw ValidationFailedException.ForField("secret", "The saved secret access key cannot be read on this server: it was saved before the signing key changed. Enter it again.");
        }

        store.Keys(keyId, secret is null ? null : secrets.Protect(secret), keepSecret: secret is null);

        // Checked before any file goes there: a bucket that refuses is refused here, with why.
        var result = await StorageRules.TestAsync(objects, Target(store), folder, cancellationToken);
        if (!result.Ok)
        {
            throw ValidationFailedException.ForField("bucket", $"Medzivo could not keep a file in this bucket: {result.Message}");
        }

        store.Tested(true, result.Message, Now);
        await db.SaveChangesAsync(cancellationToken);
        places.Forget();
        return await GetAsync(cancellationToken);
    }

    public async Task<StorageTestResultDto> TestAsync(CancellationToken cancellationToken = default)
    {
        var store = await db.FileStores.SingleOrDefaultAsync(s => s.IsActive, cancellationToken)
            ?? throw new ConflictException(ErrorCodes.InvalidState, "The clinic does not use a bucket of its own.");
        StorageTestResultDto result;
        try
        {
            result = await StorageRules.TestAsync(objects, Target(store), store.Folder, cancellationToken);
        }
        catch (StorageSecretUnreadableException ex)
        {
            result = new StorageTestResultDto(false, ex.Message);
        }

        store.Tested(result.Ok, result.Message, Now);
        await db.SaveChangesAsync(cancellationToken);
        return result;
    }

    /// <summary>New files go back to MediCore's storage; the ones in the clinic's bucket stay there, and are still found.</summary>
    public async Task<ClinicStorageDto> StopAsync(CancellationToken cancellationToken = default)
    {
        if (await db.FileStores.SingleOrDefaultAsync(s => s.IsActive, cancellationToken) is { } store)
        {
            store.Retire(Now);
            await db.SaveChangesAsync(cancellationToken);
            places.Forget();
        }

        return await GetAsync(cancellationToken);
    }

    /// <summary>In a shared installation, a customer's address is reached only where it is public (docs/26 §6).</summary>
    private ObjectStorageTarget Target(FileStore store) => new(
        store.Kind, store.ServiceUrl, store.Region, store.Bucket, store.ForcePathStyle, store.KeyId,
        store.SecretProtected is null ? null : secrets.Unprotect(store.SecretProtected),
        PublicOnly: tenant.IsMultiTenant);

    /// <summary>A secret is saved only if this server can read it: one saved under another signing key counts as none.</summary>
    private bool HasSecret(FileStore store)
    {
        if (store.SecretProtected is null)
        {
            return false;
        }

        try
        {
            secrets.Unprotect(store.SecretProtected);
            return true;
        }
        catch (StorageSecretUnreadableException)
        {
            return false;
        }
    }

    private static FileStoreDto ToDto(FileStore s, int files, bool hasSecret) => new(
        s.Id, s.Kind, s.ServiceUrl, s.Region, s.Bucket, s.Folder, s.ForcePathStyle, s.KeyId, hasSecret,
        files, s.LastTestedAt, s.LastTestOk, s.LastTestMessage, RowVersions.Encode(s.RowVersion));
}

/// <summary>How many of a clinic's files are kept in one place: pictures, documents and the logo (docs/26 §3).</summary>
public static class ClinicFileCounts
{
    /// <summary>
    /// Every file the clinic's records name: patients' photos, doctors' signatures and documents, of
    /// every branch and deleted or not — a count of files, which shows nobody a record.
    /// </summary>
    private static IQueryable<string> References(IAppDbContext db) =>
        db.Patients.IgnoreQueryFilters().Where(p => p.PhotoPath != null).Select(p => p.PhotoPath!)
            .Concat(db.Doctors.IgnoreQueryFilters().Where(d => d.SignaturePath != null).Select(d => d.SignaturePath!))
            .Concat(db.ClinicalDocuments.IgnoreQueryFilters().Select(d => d.FileReference));

    /// <summary>The pictures on letter pads, removed pads' too: they are named inside each drawing.</summary>
    public static async Task<IReadOnlyList<string>> PadPicturesAsync(IAppDbContext db, CancellationToken cancellationToken) =>
        [.. (await db.LetterPads.IgnoreQueryFilters().Select(p => p.Elements).ToListAsync(cancellationToken)).SelectMany(LetterPadJson.Pictures).Distinct(StringComparer.Ordinal)];

    /// <summary>On this server: every reference that names no connector and no bucket.</summary>
    public static async Task<int> OnServerAsync(IAppDbContext db, SettingsService settings, CancellationToken cancellationToken)
    {
        var kept = await References(db).CountAsync(r => !r.StartsWith(FileReference.StoredElsewhere), cancellationToken);
        var logo = (await settings.GetAsync<BusinessSettings>(cancellationToken)).LogoPath is { } path && !path.StartsWith('_') ? 1 : 0;
        return kept + logo + (await PadPicturesAsync(db, cancellationToken)).Count(r => !r.StartsWith('_'));
    }

    /// <summary>In the clinic's own bucket <paramref name="storeId"/>.</summary>
    public static async Task<int> OnStoreAsync(IAppDbContext db, SettingsService settings, int storeId, CancellationToken cancellationToken)
    {
        var prefix = string.Create(System.Globalization.CultureInfo.InvariantCulture, $"_s{storeId}/");
        var kept = await References(db).CountAsync(r => r.StartsWith(prefix), cancellationToken);
        var logo = (await settings.GetAsync<BusinessSettings>(cancellationToken)).LogoPath?.StartsWith(prefix, StringComparison.Ordinal) == true ? 1 : 0;
        return kept + logo + (await PadPicturesAsync(db, cancellationToken)).Count(r => r.StartsWith(prefix, StringComparison.Ordinal));
    }
}
