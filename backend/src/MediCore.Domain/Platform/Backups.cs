using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/*
 * MediCore's backups (docs/25).
 *
 * One run backs up the whole estate at one moment: the platform database, and for every clinic its
 * database and its uploaded files. Each of those is an item of its own and an object of its own at
 * the destination, so one clinic can be restored without touching another — the point of a database
 * per clinic. A run that fails part-way keeps what it managed, and trying again redoes only the rest.
 *
 * Where backups go is, unless the settings name another destination, the platform's own storage:
 * the default storage connector's bucket, under backups/ (docs/26). A destination can also be
 * another connector, a Google Drive or a OneDrive.
 */

public enum BackupProvider : byte
{
    /// <summary>A storage connector's bucket: AWS S3, MinIO, or any service that speaks S3 (docs/26).</summary>
    StorageConnector = 0,

    GoogleDrive = 1,

    OneDrive = 2,
}

public enum BackupTrigger : byte
{
    /// <summary>Due on the schedule.</summary>
    Schedule = 0,

    /// <summary>"Back up now", from the portal.</summary>
    Manual = 1,
}

public enum BackupRunStatus : byte
{
    /// <summary>"Back up now", waiting for the backup job's next look.</summary>
    Queued = 0,

    Running = 1,

    /// <summary>Every item is at the destination, and checked.</summary>
    Succeeded = 2,

    /// <summary>At least one item is not; the ones that are stay, and a retry redoes the rest.</summary>
    Failed = 3,
}

public enum BackupItemKind : byte
{
    /// <summary>The platform database: clinics, plans, payments and the people who run MediCore.</summary>
    PlatformDatabase = 0,

    /// <summary>A clinic's database: everything it has sold, bought and counted.</summary>
    ClinicDatabase = 1,

    /// <summary>A clinic's uploaded files: pictures, its logo and patients' documents.</summary>
    ClinicFiles = 2,
}

public enum BackupItemStatus : byte
{
    Pending = 0,
    Succeeded = 1,
    Failed = 2,
}

/// <summary>
/// A place backups can go besides the platform's own storage (docs/25 §4): another storage connector,
/// a Google Drive or a OneDrive. Its secrets — an OAuth client secret, the refresh token a Google or
/// Microsoft account granted — are kept encrypted, and never sent back; a connector keeps its own.
/// </summary>
public class BackupDestination : Entity<int>, IHasRowVersion
{
    public const int NameMaxLength = 80;
    public const int FolderMaxLength = 200;
    public const int KeyIdMaxLength = 256;
    public const int ProtectedMaxLength = 4096;
    public const int AccountMaxLength = 256;
    public const int MaxDeleteAfterDays = 3650;

    private BackupDestination()
    {
    }

    public BackupDestination(string name, BackupProvider provider, string folder, int deleteAfterDays, DateTime now)
    {
        Provider = provider;
        Rename(name, folder, deleteAfterDays);
        CreatedAt = now;
    }

    public string Name { get; private set; } = null!;
    public BackupProvider Provider { get; private set; }

    /// <summary>Where at the destination: every run goes under <c>{folder}/{yyyy}/{MM}/</c>.</summary>
    public string Folder { get; private set; } = "medicore-backups";

    /// <summary>
    /// Runs older than this many days are deleted from the destination by the backup job; 0 keeps
    /// them. A bucket is better served by its own lifecycle rule, and a key that may not delete.
    /// </summary>
    public int DeleteAfterDays { get; private set; }

    // ── A storage connector ────────────────────────────────────────────────
    /// <summary>The connector whose bucket the backups go to, under <see cref="Folder"/>.</summary>
    public int? ConnectorId { get; private set; }

    // ── Google Drive and OneDrive ──────────────────────────────────────────
    /// <summary>The OAuth client id.</summary>
    public string? KeyId { get; private set; }

    /// <summary>The OAuth client secret; encrypted.</summary>
    public string? SecretProtected { get; private set; }

    /// <summary>The refresh token the account granted when it was connected; encrypted.</summary>
    public string? RefreshTokenProtected { get; private set; }

    /// <summary>The account that connected it, for the portal to show: "backups@clinic.co.uk".</summary>
    public string? Account { get; private set; }

    public DateTime? ConnectedAt { get; private set; }

    /// <summary>A connection being made: the hash of its state, and its PKCE verifier (encrypted).</summary>
    public string? PendingStateHash { get; private set; }

    public string? PendingVerifierProtected { get; private set; }
    public DateTime? PendingExpiresAt { get; private set; }
    public int? PendingUserId { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public bool UsesOAuth => Provider is BackupProvider.GoogleDrive or BackupProvider.OneDrive;

    /// <summary>Whether a secret is saved for this key or client id — so a form may leave it blank to keep it.</summary>
    public bool HasSecretFor(string keyId) => SecretProtected is not null && string.Equals(KeyId, keyId, StringComparison.Ordinal);

    /// <summary>Ready to take a backup: a connector chosen; Drive or OneDrive with an account connected.</summary>
    public bool IsReady => UsesOAuth ? RefreshTokenProtected is not null : ConnectorId is not null;

    public void Rename(string name, string folder, int deleteAfterDays)
    {
        Name = name.Trim();
        Folder = folder;
        DeleteAfterDays = deleteAfterDays;
    }

    public void UseConnector(int connectorId) => ConnectorId = connectorId;

    /// <summary>The key id and secret. A null secret with <paramref name="keepSecret"/> keeps the one saved.</summary>
    public void Keys(string? keyId, string? protectedSecret, bool keepSecret)
    {
        // A different client or key id makes a saved secret — and any account it connected — meaningless.
        if (!string.Equals(keyId, KeyId, StringComparison.Ordinal))
        {
            keepSecret = false;
            if (UsesOAuth)
            {
                Disconnect();
            }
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

    /// <summary>A connection started: kept until the account's answer comes back, or ten minutes.</summary>
    public void BeginConnect(string stateHash, string verifierProtected, int userId, DateTime expiresAt)
    {
        PendingStateHash = stateHash;
        PendingVerifierProtected = verifierProtected;
        PendingUserId = userId;
        PendingExpiresAt = expiresAt;
    }

    public void Connected(string refreshTokenProtected, string? account, DateTime now)
    {
        RefreshTokenProtected = refreshTokenProtected;
        Account = account;
        ConnectedAt = now;
        ClearPending();
    }

    public void Disconnect()
    {
        RefreshTokenProtected = null;
        Account = null;
        ConnectedAt = null;
        ClearPending();
    }

    public void ClearPending()
    {
        PendingStateHash = null;
        PendingVerifierProtected = null;
        PendingUserId = null;
        PendingExpiresAt = null;
    }

    public void Touched(DateTime now) => UpdatedAt = now;
}

/// <summary>When the estate is backed up, and to which destination (docs/25 §3). One row.</summary>
public class BackupSettings : Entity<int>, IHasRowVersion
{
    private BackupSettings()
    {
    }

    public BackupSettings(bool enabled, int everyHours, string firstAtUtc, int keepLocalRuns, int? destinationId)
    {
        Update(enabled, everyHours, firstAtUtc, keepLocalRuns, destinationId);
    }

    /// <summary>
    /// Before anyone has saved a schedule: on, every 8 hours from 01:00 UTC, to the platform's own
    /// storage — so backups start as soon as a default storage connector is set up (docs/25 §3).
    /// </summary>
    public static BackupSettings Default() => new(true, 8, "01:00", 2, null);

    public bool Enabled { get; private set; }

    /// <summary>1, 2, 3, 4, 6, 8, 12 or 24: the runs fall at the same times every day.</summary>
    public int EveryHours { get; private set; } = 8;

    /// <summary>The day's first run, UTC, <c>HH:mm</c>.</summary>
    public string FirstAtUtc { get; private set; } = "01:00";

    /// <summary>How many of the newest runs also stay on this server's disk, for a quick restore.</summary>
    public int KeepLocalRuns { get; private set; } = 2;

    /// <summary>The destination backups go to; null for the platform's own storage — the default connector's bucket, under backups/.</summary>
    public int? DestinationId { get; private set; }

    public DateTime? UpdatedAt { get; private set; }
    public int? UpdatedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Update(bool enabled, int everyHours, string firstAtUtc, int keepLocalRuns, int? destinationId)
    {
        Enabled = enabled;
        EveryHours = everyHours;
        FirstAtUtc = firstAtUtc;
        KeepLocalRuns = keepLocalRuns;
        DestinationId = destinationId;
    }

    public void Touched(int? by, DateTime now)
    {
        UpdatedBy = by;
        UpdatedAt = now;
    }
}

/// <summary>One backup of the estate: when it was due or asked for, where it went, and what it holds.</summary>
public class BackupRun : Entity<long>
{
    public const int PrefixMaxLength = 300;
    public const int ErrorMaxLength = 1000;

    private readonly List<BackupItem> _items = [];

    private BackupRun()
    {
    }

    private BackupRun(BackupTrigger trigger, DateTime? slotAt, BackupRunStatus status, int? requestedBy, int? destinationId, int? connectorId, DateTime createdAt)
    {
        Trigger = trigger;
        SlotAt = slotAt;
        Status = status;
        RequestedBy = requestedBy;
        DestinationId = destinationId;
        ConnectorId = destinationId is null ? connectorId : null;
        CreatedAt = createdAt;
    }

    /// <summary>
    /// The run for a time on the schedule. The slot is unique: two processes never make it twice.
    /// It is made already failed with no attempts, so the first claim is the same as a retry's.
    /// </summary>
    public static BackupRun Scheduled(DateTime slotAt, DateTime now) =>
        new(BackupTrigger.Schedule, DateTime.SpecifyKind(slotAt, DateTimeKind.Utc), BackupRunStatus.Failed, null, null, null, now);

    /// <summary>"Back up now", queued for the backup job — to a destination, or to the platform's own storage on a connector.</summary>
    public static BackupRun Requested(int requestedBy, int? destinationId, int? connectorId, DateTime now) =>
        new(BackupTrigger.Manual, null, BackupRunStatus.Queued, requestedBy, destinationId, connectorId, now);

    public BackupTrigger Trigger { get; private set; }

    /// <summary>The time on the schedule it was due; null for "Back up now".</summary>
    public DateTime? SlotAt { get; private set; }

    public BackupRunStatus Status { get; private set; }

    /// <summary>How many times it has been started, the first time included.</summary>
    public int Attempts { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime? StartedAt { get; private set; }
    public DateTime? FinishedAt { get; private set; }

    /// <summary>
    /// When it last finished an item. A run of many clinics may take longer than any one of them, so a
    /// run is abandoned for making no progress, not for having started long ago.
    /// </summary>
    public DateTime? LastProgressAt { get; private set; }

    /// <summary>
    /// Where it went. Asked for elsewhere, the destination named; otherwise set when it first starts,
    /// and kept by a retry — so a run never ends up half in one place and half in another.
    /// </summary>
    public int? DestinationId { get; private set; }

    /// <summary>The storage connector whose bucket holds the run's files — the platform's own storage, or a connector destination.</summary>
    public int? ConnectorId { get; private set; }

    /// <summary>The destination's name and provider when the run started: a destination deleted later still names its backups.</summary>
    public string? DestinationName { get; private set; }

    public BackupProvider? Provider { get; private set; }

    /// <summary>The folder at the destination that holds every item of this run.</summary>
    public string? Prefix { get; private set; }

    /// <summary>The bytes of every item that made it.</summary>
    public long TotalBytes { get; private set; }

    public string? Error { get; private set; }

    /// <summary>The platform user who asked for it; null when it was due on the schedule.</summary>
    public int? RequestedBy { get; private set; }

    /// <summary>When its files were deleted from the destination for being older than it keeps.</summary>
    public DateTime? RemovedAt { get; private set; }

    public IReadOnlyList<BackupItem> Items => _items;

    /// <summary>The time the run is named after: when it was due, or when it was asked for.</summary>
    public DateTime NamedAt => SlotAt ?? CreatedAt;

    /// <summary>Where the run goes, the first time it starts; a retry keeps the same place.</summary>
    public void Target(BackupDestination destination, string prefix)
    {
        if (Prefix is not null)
        {
            return;
        }

        DestinationId = destination.Id;
        ConnectorId = destination.Provider == BackupProvider.StorageConnector ? destination.ConnectorId : null;
        DestinationName = destination.Name;
        Provider = destination.Provider;
        Prefix = prefix;
    }

    /// <summary>The platform's own storage, the first time it starts: a connector's bucket; a retry keeps the same place.</summary>
    public void TargetStorage(int connectorId, string connectorName, string prefix)
    {
        if (Prefix is not null)
        {
            return;
        }

        DestinationId = null;
        ConnectorId = connectorId;
        DestinationName = connectorName;
        Provider = BackupProvider.StorageConnector;
        Prefix = prefix;
    }

    public BackupItem AddItem(BackupItemKind kind, int? clinicId, string? clinicCode, string? databaseName)
    {
        var item = new BackupItem(kind, clinicId, clinicCode, databaseName);
        _items.Add(item);
        return item;
    }

    /// <summary>Every item done: succeeded when they all made it, failed with the first reason otherwise.</summary>
    public void Finish(DateTime now)
    {
        FinishedAt = now;
        TotalBytes = _items.Where(item => item.Status == BackupItemStatus.Succeeded).Sum(item => item.SizeBytes ?? 0);
        var failed = _items.Where(item => item.Status != BackupItemStatus.Succeeded).ToList();
        if (failed.Count == 0 && _items.Count > 0)
        {
            Status = BackupRunStatus.Succeeded;
            Error = null;
            return;
        }

        Status = BackupRunStatus.Failed;
        var first = failed.FirstOrDefault();
        Error = Clip(first is null
            ? "There was nothing to back up."
            : $"{failed.Count} of {_items.Count} not backed up. {first.Describe()}: {first.Error ?? "not started"}");
    }

    /// <summary>A run that could not start at all — no destination, no connection — fails with why.</summary>
    public void Fail(DateTime now, string reason)
    {
        Status = BackupRunStatus.Failed;
        FinishedAt = now;
        Error = Clip(reason);
    }

    public void Removed(DateTime now) => RemovedAt = now;

    public void Progressed(DateTime now) => LastProgressAt = now;

    private static string Clip(string reason) =>
        reason.Length > ErrorMaxLength ? reason[..(ErrorMaxLength - 1)] + "…" : reason;
}

/// <summary>One thing a run backs up, and the file at the destination that holds it.</summary>
public class BackupItem : Entity<long>
{
    public const int PathMaxLength = 500;
    public const int RemoteIdMaxLength = 300;
    public const int ErrorMaxLength = 1000;
    public const int DatabaseNameMaxLength = 128;

    private BackupItem()
    {
    }

    internal BackupItem(BackupItemKind kind, int? clinicId, string? clinicCode, string? databaseName)
    {
        Kind = kind;
        ClinicId = clinicId;
        ClinicCode = clinicCode;
        DatabaseName = databaseName;
        Status = BackupItemStatus.Pending;
    }

    public long RunId { get; private set; }
    public BackupItemKind Kind { get; private set; }

    /// <summary>The clinic it belongs to; null for the platform database.</summary>
    public int? ClinicId { get; private set; }

    /// <summary>The clinic's code at the time, kept: a clinic cancelled later still names its backups.</summary>
    public string? ClinicCode { get; private set; }

    public string? DatabaseName { get; private set; }

    public BackupItemStatus Status { get; private set; }

    /// <summary>Its path at the destination: <c>medicore-backups/2026/09/2026-09-16-0100Z/clinics/demo.dump</c>.</summary>
    public string? Path { get; private set; }

    /// <summary>The destination's own id for it: the S3 key, or the Google Drive or OneDrive file id.</summary>
    public string? RemoteId { get; private set; }

    public long? SizeBytes { get; private set; }

    /// <summary>SHA-256 of the file as uploaded, hex: a downloaded copy can be checked against it.</summary>
    public string? Sha256 { get; private set; }

    public string? Error { get; private set; }
    public DateTime? FinishedAt { get; private set; }

    /// <summary>A backup holds a clinic's customers and takings: the last person to download it is kept.</summary>
    public DateTime? LastDownloadedAt { get; private set; }

    public int? LastDownloadedBy { get; private set; }

    public void Succeed(string path, string remoteId, long sizeBytes, string sha256, DateTime now)
    {
        Status = BackupItemStatus.Succeeded;
        Path = path;
        RemoteId = remoteId;
        SizeBytes = sizeBytes;
        Sha256 = sha256;
        Error = null;
        FinishedAt = now;
    }

    public void Fail(string reason, DateTime now)
    {
        Status = BackupItemStatus.Failed;
        Error = reason.Length > ErrorMaxLength ? reason[..(ErrorMaxLength - 1)] + "…" : reason;
        FinishedAt = now;
    }

    public void Downloaded(int by, DateTime now)
    {
        LastDownloadedAt = now;
        LastDownloadedBy = by;
    }

    /// <summary>"The platform database", "Clinic demo's database", "Clinic demo's files".</summary>
    public string Describe() => Kind switch
    {
        BackupItemKind.PlatformDatabase => "The platform database",
        BackupItemKind.ClinicDatabase => $"Clinic {ClinicCode}'s database",
        _ => $"Clinic {ClinicCode}'s files",
    };

    /// <summary>Its file name at the destination and on this server.</summary>
    public string FileName => Kind switch
    {
        BackupItemKind.PlatformDatabase => "platform.dump",
        BackupItemKind.ClinicDatabase => $"{ClinicCode}.dump",
        _ => $"{ClinicCode}-files.zip",
    };
}
