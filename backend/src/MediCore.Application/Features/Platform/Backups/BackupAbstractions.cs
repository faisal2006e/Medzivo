using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform.Backups;

/// <summary>
/// A destination with its secrets decrypted, for the client that talks to it (docs/25 §4). Lives
/// only as long as one operation; never logged, never returned to anyone.
/// </summary>
public sealed class BackupTarget
{
    /// <summary>The destination, for a refresh token to be written back to; 0 for the platform's own storage.</summary>
    public required int DestinationId { get; init; }

    public required BackupProvider Provider { get; init; }
    public required string Folder { get; init; }

    /// <summary>A storage connector's bucket: where it points, its secret decrypted.</summary>
    public ObjectStorageTarget? Storage { get; init; }

    /// <summary>The OAuth client id.</summary>
    public string? KeyId { get; init; }

    /// <summary>The OAuth client secret.</summary>
    public string? Secret { get; init; }

    /// <summary>The refresh token a Google or Microsoft account granted.</summary>
    public string? RefreshToken { get; init; }

    /// <summary>Called when a provider hands back a new refresh token, so the new one is kept.</summary>
    public Action<string>? RefreshTokenRotated { get; init; }

    /// <summary>The refresh token as it is saved (encrypted): a rotated one replaces only that, never a newer connection.</summary>
    public string? SavedRefreshToken { get; set; }

    /// <summary>A refresh token the provider sent in place of the saved one, until it is written back.</summary>
    public string? RotatedRefreshToken { get; set; }
}

/// <summary>A file at the destination: its own id for it, and the size the destination holds.</summary>
public sealed record StoredFile(string RemoteId, long SizeBytes);

/// <summary>
/// Somewhere backups can go: a storage connector's bucket, a Google Drive or a OneDrive (docs/25 §4). Each
/// implementation checks its own upload arrived whole before it answers.
/// </summary>
public interface IBackupDestinationClient
{
    BackupProvider Provider { get; }

    /// <summary>
    /// Uploads <paramref name="localFile"/> to <paramref name="path"/>, then confirms the destination
    /// holds all of it — by its checksum where the destination keeps one, else by its size.
    /// </summary>
    Task<StoredFile> UploadAsync(BackupTarget target, string path, string localFile, string sha256, CancellationToken cancellationToken = default);

    /// <summary>Opens a stored backup for reading, to stream it to whoever is downloading it.</summary>
    Task<Stream> OpenReadAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default);

    /// <summary>Deletes a stored backup; a file already gone is not an error.</summary>
    Task DeleteAsync(BackupTarget target, string remoteId, CancellationToken cancellationToken = default);

    /// <summary>Writes a small file, reads it back and removes it: proof the destination will take a backup. Returns where it wrote.</summary>
    Task<string> TestAsync(BackupTarget target, CancellationToken cancellationToken = default);
}

/// <summary>What a Google or Microsoft account granted when it was connected.</summary>
public sealed record OAuthGrant(string RefreshToken, string? Account);

/// <summary>The sign-in that connects a Google Drive or a OneDrive (docs/25 §5).</summary>
public interface IBackupOAuthProvider
{
    BackupProvider Provider { get; }

    /// <summary>Where to send the operator to sign in and approve access.</summary>
    Uri AuthorizeUri(string clientId, Uri redirectUri, string state, string codeChallenge);

    /// <summary>Exchanges the code the account's approval sent back for a refresh token.</summary>
    Task<OAuthGrant> RedeemAsync(string clientId, string clientSecret, Uri redirectUri, string code, string codeVerifier, CancellationToken cancellationToken = default);
}

/// <summary>Writes a database to a backup file with pg_dump, and checks it restores (docs/25 §2).</summary>
public interface IDatabaseBackupWriter
{
    /// <summary>
    /// The folder on this server backups are written to before they are uploaded.
    /// </summary>
    string? Folder { get; }

    /// <summary>Why backups cannot run on this server, in a sentence for the portal; null when they can.</summary>
    string? Missing { get; }

    /// <summary><c>pg_dump</c> to <paramref name="file"/>, then <c>pg_restore --list</c> to read it back.</summary>
    Task BackupAsync(string databaseName, string file, CancellationToken cancellationToken = default);
}

/// <summary>A clinic's uploaded files on this server — media and private — as one zip (docs/25 §2).</summary>
public interface IClinicFilesArchiver
{
    /// <summary>
    /// Whether the clinic keeps any file on this server. Files in storage are the bucket's to keep
    /// (docs/26 §7): a backup takes only what is still here.
    /// </summary>
    bool HasFiles(string clinicCode);

    /// <summary>Writes the clinic's files to <paramref name="file"/>; returns how many it holds.</summary>
    Task<int> ArchiveAsync(string clinicCode, string file, CancellationToken cancellationToken = default);
}

/// <summary>
/// The destinations' secrets, encrypted at rest (AES-256-GCM, a key derived from the signing key).
/// A copy of the platform database alone does not hand over the bucket or the drive.
/// </summary>
public interface IBackupSecrets
{
    string Protect(string secret);

    /// <summary>Decrypts; throws <see cref="BackupSecretUnreadableException"/> when the key it was encrypted with has changed.</summary>
    string Unprotect(string protectedSecret);

    /// <summary>A one-way fingerprint, for comparing a value without keeping it (an OAuth state).</summary>
    string Hash(string value);

    /// <summary>
    /// Seals a download link under a key of its own, never the secrets' — so no secret anyone saved,
    /// read back from a copy of the database, can pass for a link.
    /// </summary>
    string SealLink(string payload);

    /// <summary>What a link this server sealed says; null for anything else.</summary>
    string? OpenLink(string sealedLink);
}

/// <summary>A saved secret this server can no longer read: the signing key changed since it was saved.</summary>
public sealed class BackupSecretUnreadableException(string message, Exception inner) : Exception(message, inner);
