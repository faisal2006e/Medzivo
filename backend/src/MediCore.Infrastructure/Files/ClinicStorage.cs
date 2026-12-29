using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Identity;
using MediCore.Infrastructure.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;

namespace MediCore.Infrastructure.Files;

/// <summary>
/// Storage secrets — a connector's or a clinic's own bucket's secret access key — encrypted with
/// AES-256-GCM under a key derived from the signing key with a label of their own (docs/26 §6).
/// </summary>
public sealed class StorageSecrets(IOptions<JwtOptions> jwtOptions) : IStorageSecrets
{
    private const int NonceSize = 12;
    private const int TagSize = 16;

    private readonly byte[] _key = HKDF.DeriveKey(
        HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-storage-secrets-v1"));

    public string Protect(string secret)
    {
        var plain = Encoding.UTF8.GetBytes(secret);
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagSize];
        using (var aes = new AesGcm(_key, TagSize))
        {
            aes.Encrypt(nonce, plain, cipher, tag);
        }

        return Convert.ToBase64String([.. nonce, .. cipher, .. tag]);
    }

    public string Unprotect(string protectedSecret)
    {
        try
        {
            var all = Convert.FromBase64String(protectedSecret);
            if (all.Length < NonceSize + TagSize)
            {
                throw new CryptographicException("Too short.");
            }

            var plain = new byte[all.Length - NonceSize - TagSize];
            using (var aes = new AesGcm(_key, TagSize))
            {
                aes.Decrypt(all.AsSpan(0, NonceSize), all.AsSpan(NonceSize, plain.Length), all.AsSpan(all.Length - TagSize), plain);
            }

            return Encoding.UTF8.GetString(plain);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            throw new StorageSecretUnreadableException(
                "The storage's saved secret cannot be read on this server — the signing key has changed since it was saved. Enter the secret access key again.",
                ex);
        }
    }
}

/// <summary>What the storage services read is kept for half a minute, and forgotten at once when one of them changes.</summary>
internal static class StorageCache
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromSeconds(30);

    private static CancellationTokenSource _reset = new();

    public static MemoryCacheEntryOptions Options() => new MemoryCacheEntryOptions()
        .SetAbsoluteExpiration(Lifetime)
        .AddExpirationToken(new CancellationChangeToken(_reset.Token));

    public static void Forget()
    {
        var previous = Interlocked.Exchange(ref _reset, new CancellationTokenSource());
        previous.Cancel();
        previous.Dispose();
    }
}

/// <summary>
/// The platform's storage connectors, from the platform database (docs/26 §2). With one clinic per
/// installation there is no platform, and so no connector: a clinic's own bucket, or this server.
/// </summary>
public sealed class StorageConnectors(
    IServiceProvider services,
    IOptions<PlatformOptions> platform,
    ITenantContext tenant,
    IStorageSecrets secrets,
    IMemoryCache cache,
    TimeProvider time) : IStorageConnectors
{
    public async Task<StorageConnectorInfo?> DefaultAsync(CancellationToken cancellationToken = default)
    {
        if (!platform.Value.IsMulti)
        {
            return null;
        }

        var id = await cache.GetOrCreateAsync("storage:connector:default", async entry =>
        {
            entry.SetOptions(StorageCache.Options());
            return await Db().StorageConnectors.AsNoTracking()
                .Where(c => c.IsDefault && c.IsEnabled)
                .Select(c => (int?)c.Id)
                .FirstOrDefaultAsync(cancellationToken);
        });

        return id is { } defaultId ? await GetAsync(defaultId, cancellationToken) : null;
    }

    public async Task<StorageConnectorInfo?> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        if (!platform.Value.IsMulti)
        {
            return null;
        }

        var connector = await cache.GetOrCreateAsync($"storage:connector:{id}", async entry =>
        {
            entry.SetOptions(StorageCache.Options());
            return await Db().StorageConnectors.AsNoTracking().SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        });

        return connector is null
            ? null
            : new StorageConnectorInfo(
                connector.Id,
                connector.Name,
                connector.IsEnabled,
                connector.IsDefault,
                connector.RootFolder,
                new ObjectStorageTarget(
                    connector.Kind,
                    connector.ServiceUrl,
                    connector.Region,
                    connector.Bucket,
                    connector.ForcePathStyle,
                    connector.KeyId,
                    connector.SecretProtected is null ? null : secrets.Unprotect(connector.SecretProtected)));
    }

    public async Task RecordClinicAsync(int connectorId, CancellationToken cancellationToken = default)
    {
        if (!platform.Value.IsMulti || tenant.Clinic is not { } clinic)
        {
            return;
        }

        var key = $"storage:connector-clinic:{connectorId}:{clinic.ClinicId}";
        if (cache.TryGetValue(key, out _))
        {
            return;
        }

        var db = Db();
        if (!await db.StorageConnectorClinics.AnyAsync(s => s.ConnectorId == connectorId && s.ClinicId == clinic.ClinicId, cancellationToken))
        {
            db.StorageConnectorClinics.Add(new StorageConnectorClinic(connectorId, clinic.ClinicId, time.GetUtcNow().UtcDateTime));
            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                // Another upload of the same clinic wrote it first.
            }
        }

        cache.Set(key, true, TimeSpan.FromHours(12));
    }

    public void Forget() => StorageCache.Forget();

    private PlatformDbContext Db() => services.GetRequiredService<PlatformDbContext>();
}

/// <summary>
/// Where the clinic of the scope keeps its files (docs/26 §3): its own bucket while one is in use; else
/// the platform's default connector, in the clinic's own folder; else this server's disk.
/// </summary>
public sealed class ClinicFilePlaces(
    IAppDbContext db,
    IStorageConnectors connectors,
    IStorageSecrets secrets,
    ITenantContext tenant,
    IMemoryCache cache) : IClinicFilePlaces
{
    public static readonly FileLocation Server = new(FilePlace.Server, 0, "this server", null, string.Empty);

    public async Task<FileLocation> CurrentAsync(CancellationToken cancellationToken = default)
    {
        var active = await cache.GetOrCreateAsync($"{tenant.Scope}storage:store:active", async entry =>
        {
            entry.SetOptions(StorageCache.Options());
            return await db.FileStores.AsNoTracking().Where(s => s.IsActive).Select(s => (int?)s.Id).FirstOrDefaultAsync(cancellationToken);
        });
        if (active is { } storeId && await StoreAsync(storeId, cancellationToken) is { } store)
        {
            return store;
        }

        if (tenant.Clinic is not null && await connectors.DefaultAsync(cancellationToken) is { } connector)
        {
            return ForConnector(connector);
        }

        return Server;
    }

    public async Task<FileLocation?> ResolveAsync(FileReference reference, CancellationToken cancellationToken = default) => reference.Place switch
    {
        FilePlace.Server => Server,
        FilePlace.Connector => tenant.Clinic is not null && await connectors.GetAsync(reference.PlaceId, cancellationToken) is { } connector ? ForConnector(connector) : null,
        FilePlace.ClinicStore => await StoreAsync(reference.PlaceId, cancellationToken),
        _ => null,
    };

    public void Forget() => StorageCache.Forget();

    /// <summary>A connector as this clinic uses it: its folder under the connector's root folder.</summary>
    private FileLocation ForConnector(StorageConnectorInfo connector)
    {
        var clinicFolder = tenant.Clinic!.Code;
        var prefix = connector.RootFolder.Length == 0 ? clinicFolder : $"{connector.RootFolder}/{clinicFolder}";
        return new FileLocation(FilePlace.Connector, connector.Id, $"{connector.Name} ({connector.Target.Describe()})", connector.Target, prefix);
    }

    private async Task<FileLocation?> StoreAsync(int id, CancellationToken cancellationToken)
    {
        var store = await cache.GetOrCreateAsync($"{tenant.Scope}storage:store:{id}", async entry =>
        {
            entry.SetOptions(StorageCache.Options());
            return await db.FileStores.AsNoTracking().SingleOrDefaultAsync(s => s.Id == id, cancellationToken);
        });

        if (store is null)
        {
            return null;
        }

        var target = new ObjectStorageTarget(
            store.Kind,
            store.ServiceUrl,
            store.Region,
            store.Bucket,
            store.ForcePathStyle,
            store.KeyId,
            store.SecretProtected is null ? null : secrets.Unprotect(store.SecretProtected),
            PublicOnly: tenant.IsMultiTenant);
        return new FileLocation(FilePlace.ClinicStore, store.Id, $"the clinic's own storage ({target.Describe()})", target, store.Folder);
    }
}

/// <summary>
/// The clinic's files, wherever each is kept (docs/26 §3): written to where the clinic's files go now,
/// and read, replaced and removed where each was written. Public and private files are kept apart —
/// in two folders on this server, under <c>media/</c> and <c>private/</c> in a bucket — so a public
/// address can never name a private file.
/// </summary>
public sealed partial class ClinicFiles
{
    private readonly IClinicFilePlaces _places;
    private readonly IStorageConnectors _connectors;
    private readonly IObjectStorage _objects;
    private readonly ITenantContext _tenant;
    private readonly ILogger<ClinicFiles> _logger;

    public ClinicFiles(
        IClinicFilePlaces places,
        IStorageConnectors connectors,
        IObjectStorage objects,
        IOptions<FileStorageOptions> options,
        ITenantContext tenant,
        ILogger<ClinicFiles> logger,
        IHostEnvironment? environment = null)
    {
        _places = places;
        _connectors = connectors;
        _objects = objects;
        _tenant = tenant;
        _logger = logger;
        MediaRoot = LocalFiles.Resolve(options.Value.Root, environment);
        PrivateRoot = LocalFiles.Resolve(options.Value.PrivateRoot, environment);
        if (LocalFiles.IsInside(PrivateRoot, MediaRoot) || LocalFiles.IsInside(MediaRoot, PrivateRoot))
        {
            throw new InvalidOperationException("Storage:PrivateRoot must not overlap Storage:Root — the media folder is served publicly under /media.");
        }
    }

    /// <summary>The media folder of every clinic on this server.</summary>
    public string MediaRoot { get; }

    /// <summary>The private folder of every clinic on this server.</summary>
    public string PrivateRoot { get; }

    /// <summary>This clinic's folder on this server, for public or private files.</summary>
    public string LocalRoot(FileVisibility visibility) =>
        LocalFiles.ForClinic(visibility == FileVisibility.Public ? MediaRoot : PrivateRoot, _tenant);

    public async Task<string> SaveAsync(FileVisibility visibility, Stream content, string folder, string extension, CancellationToken cancellationToken = default)
    {
        if (!FileReference.IsFolder(folder))
        {
            throw new ArgumentException($"'{folder}' is not a valid storage folder.", nameof(folder));
        }

        if (!FileReference.IsExtension(extension))
        {
            throw new ArgumentException($"'{extension}' is not a valid file extension.", nameof(extension));
        }

        var name = FileReference.NewName(extension);
        FileLocation place;
        try
        {
            place = await _places.CurrentAsync(cancellationToken);
        }
        catch (StorageSecretUnreadableException ex)
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"The file could not be stored: {ex.Message}");
        }

        if (place.Place == FilePlace.Server)
        {
            await LocalFiles.WriteAsync(LocalRoot(visibility), folder, name, content, cancellationToken);
            return FileReference.OnServer(folder, name).ToString();
        }

        var reference = FileReference.At(place.Place, place.PlaceId, folder, name);
        try
        {
            await _objects.PutAsync(place.Target!, reference.ObjectKey(place.KeyPrefix, visibility), content, FileContentTypes.Of(extension), cancellationToken);
        }
        catch (ObjectStorageException ex)
        {
            throw new ConflictException(ErrorCodes.InvalidState, $"The file could not be stored in {place.Label}: {ex.Message}");
        }

        if (place.Place == FilePlace.Connector)
        {
            await _connectors.RecordClinicAsync(place.PlaceId, cancellationToken);
        }

        return reference.ToString();
    }

    /// <summary>The file, wherever it was written; null when it is gone.</summary>
    public async Task<ObjectContent?> OpenAsync(FileVisibility visibility, string? value, CancellationToken cancellationToken = default)
    {
        if (!FileReference.TryParse(value, out var reference))
        {
            return null;
        }

        try
        {
            if (reference.Place == FilePlace.Server)
            {
                if (LocalFiles.FullPath(LocalRoot(visibility), reference.RelativePath) is { } path && File.Exists(path))
                {
                    var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 81_920, useAsync: true);
                    return new ObjectContent(file, file.Length, FileContentTypes.Of(path));
                }

                // Moved to storage since this address was handed out (docs/26 §4) — a till's copy of the
                // catalogue, a page still open: the same file, where the clinic's files are kept now.
                var current = await _places.CurrentAsync(cancellationToken);
                return current.Place == FilePlace.Server
                    ? null
                    : await GetAsync(current, reference.MovedTo(current.Place, current.PlaceId), visibility, cancellationToken);
            }

            return await _places.ResolveAsync(reference, cancellationToken) is { } place
                ? await GetAsync(place, reference, visibility, cancellationToken)
                : null;
        }
        catch (StorageSecretUnreadableException ex)
        {
            LogReadFailed(_logger, reference.ToString(), ex);
            return null;
        }
    }

    /// <summary>Removes the file where it was written. One already gone, or a bucket that refuses, is logged: the file row is what counts.</summary>
    public async Task DeleteAsync(FileVisibility visibility, string value, CancellationToken cancellationToken = default)
    {
        if (!FileReference.TryParse(value, out var reference))
        {
            LogUnreadableReference(_logger, value);
            return;
        }

        if (reference.Place == FilePlace.Server)
        {
            LocalFiles.Delete(LocalRoot(visibility), reference.RelativePath);
            return;
        }

        try
        {
            if (await _places.ResolveAsync(reference, cancellationToken) is { } place)
            {
                await _objects.DeleteAsync(place.Target!, reference.ObjectKey(place.KeyPrefix, visibility), cancellationToken);
            }
        }
        catch (Exception ex) when (ex is ObjectStorageException or StorageSecretUnreadableException)
        {
            LogDeleteFailed(_logger, value, ex);
        }
    }

    private async Task<ObjectContent?> GetAsync(FileLocation place, FileReference reference, FileVisibility visibility, CancellationToken cancellationToken)
    {
        try
        {
            return await _objects.GetAsync(place.Target!, reference.ObjectKey(place.KeyPrefix, visibility), cancellationToken);
        }
        catch (ObjectStorageException ex)
        {
            LogReadFailed(_logger, reference.ToString(), ex);
            return null;
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "A stored file reference could not be read: {Reference}")]
    private static partial void LogUnreadableReference(ILogger logger, string reference);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The file {Reference} could not be removed from storage; it is left there")]
    private static partial void LogDeleteFailed(ILogger logger, string reference, Exception ex);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The file {Reference} could not be read from storage")]
    private static partial void LogReadFailed(ILogger logger, string reference, Exception ex);
}

/// <summary>Letter-pad pictures and the logo: public, served under <c>/media/{reference}</c>.</summary>
public sealed class MediaFileStorage(ClinicFiles files) : IFileStorage
{
    public Task<string> SaveAsync(Stream content, string folder, string extension, CancellationToken cancellationToken = default) =>
        files.SaveAsync(FileVisibility.Public, content, folder, extension, cancellationToken);

    public Task DeleteAsync(string reference, CancellationToken cancellationToken = default) =>
        files.DeleteAsync(FileVisibility.Public, reference, cancellationToken);
}

/// <summary>patients' photos and documents: handed out only by the API, after its permission check.</summary>
public sealed class PrivateFileStorage(ClinicFiles files) : IPrivateFileStorage
{
    public Task<string> SaveAsync(Stream content, string folder, string extension, CancellationToken cancellationToken = default) =>
        files.SaveAsync(FileVisibility.Private, content, folder, extension, cancellationToken);

    public async Task<Stream?> OpenReadAsync(string reference, CancellationToken cancellationToken = default) =>
        (await files.OpenAsync(FileVisibility.Private, reference, cancellationToken))?.Content;

    public Task DeleteAsync(string reference, CancellationToken cancellationToken = default) =>
        files.DeleteAsync(FileVisibility.Private, reference, cancellationToken);
}
