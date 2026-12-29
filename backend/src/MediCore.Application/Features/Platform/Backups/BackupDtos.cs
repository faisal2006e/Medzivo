using System.Text.RegularExpressions;
using MediCore.Domain.Platform;
using FluentValidation;

namespace MediCore.Application.Features.Platform.Backups;

/// <summary>The schedule, and the destination backups use.</summary>
public sealed record BackupSettingsDto(
    bool Enabled,
    int EveryHours,
    string FirstAtUtc,
    int KeepLocalRuns,
    int? DestinationId,
    DateTime? UpdatedAt,
    string? RowVersion);

public sealed record SaveBackupSettingsRequest(
    bool Enabled,
    int EveryHours,
    string FirstAtUtc,
    int KeepLocalRuns,
    int? DestinationId,
    string? RowVersion);

/// <summary>A destination as the portal shows it: never a secret, only whether one is saved.</summary>
public sealed record BackupDestinationDto(
    int Id,
    string Name,
    BackupProvider Provider,
    string Folder,
    int DeleteAfterDays,
    int? ConnectorId,
    string? ConnectorName,
    string? Bucket,
    string? KeyId,
    bool HasSecret,
    string? Account,
    DateTime? ConnectedAt,
    bool Ready,
    bool InUse,
    string RowVersion);

/// <summary>
/// A destination to save: a storage connector and a folder in its bucket, or a Google Drive or
/// OneDrive app's client id and secret. <see cref="Secret"/> null keeps the saved one.
/// </summary>
public sealed record SaveBackupDestinationRequest(
    string Name,
    BackupProvider Provider,
    string? Folder,
    int DeleteAfterDays,
    int? ConnectorId,
    string? KeyId,
    string? Secret,
    string? RowVersion);

/// <summary>The platform's own storage, where backups go unless the settings name a destination: the default connector's bucket.</summary>
public sealed record PlatformStorageDto(int ConnectorId, string Name, string Bucket, string Folder);

/// <summary>"Back up now" — to the destination the settings name, or to another.</summary>
public sealed record BackupNowRequest(int? DestinationId);

public sealed record BackupItemDto(
    long Id,
    BackupItemKind Kind,
    string? ClinicCode,
    BackupItemStatus Status,
    string? Path,
    long? SizeBytes,
    string? Sha256,
    string? Error,
    DateTime? FinishedAt,
    DateTime? LastDownloadedAt);

public sealed record BackupRunDto(
    long Id,
    BackupTrigger Trigger,
    DateTime? SlotAt,
    BackupRunStatus Status,
    int Attempts,
    DateTime CreatedAt,
    DateTime? StartedAt,
    DateTime? FinishedAt,
    int? DestinationId,
    string? DestinationName,
    BackupProvider? Provider,
    string? Prefix,
    long TotalBytes,
    string? Error,
    string? RequestedBy,
    DateTime? RemovedAt,
    IReadOnlyList<BackupItemDto> Items);

/// <summary>Settings → Backups, all at once: the schedule, how things stand, the destinations and the recent runs.</summary>
public sealed record BackupOverviewDto(
    BackupSettingsDto Settings,
    IReadOnlyList<int> EveryHoursOptions,
    IReadOnlyList<string> TimesUtc,
    DateTime? NextAt,
    string? Problem,
    bool Overdue,
    string? LocalFolder,
    PlatformStorageDto? PlatformStorage,
    BackupRunDto? LastSucceeded,
    IReadOnlyList<BackupDestinationDto> Destinations,
    IReadOnlyList<BackupRunDto> Runs);

public sealed record BackupRequestedDto(long Id);

public sealed record BackupTestResultDto(bool Ok, string Message);

public sealed record BackupConnectDto(string AuthorizeUrl);

/// <summary>A link that streams one backup, for a few minutes. It is recorded who asked for it.</summary>
public sealed record BackupDownloadDto(string Url, string FileName, int ExpiresInSeconds);

public sealed class SaveBackupSettingsRequestValidator : AbstractValidator<SaveBackupSettingsRequest>
{
    public SaveBackupSettingsRequestValidator()
    {
        RuleFor(x => x.EveryHours).Must(hours => BackupSchedule.Intervals.Contains(hours))
            .WithMessage("Every 1, 2, 3, 4, 6, 8, 12 or 24 hours, so the runs fall at the same times every day.");
        RuleFor(x => x.FirstAtUtc).Must(time => BackupSchedule.TryTime(time?.Trim()) is not null)
            .WithMessage("A time of day, such as 01:00.");
        RuleFor(x => x.KeepLocalRuns).InclusiveBetween(0, 30);
    }
}

public sealed class SaveBackupDestinationRequestValidator : AbstractValidator<SaveBackupDestinationRequest>
{
    public SaveBackupDestinationRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(BackupDestination.NameMaxLength);
        RuleFor(x => x.Provider).IsInEnum();
        RuleFor(x => x.Folder).Must(folder => folder is null || BackupFolders.Normalise(folder) is not null)
            .WithMessage("A folder such as medicore-backups — letters, digits, hyphens, underscores, dots and slashes.");
        RuleFor(x => x.DeleteAfterDays).InclusiveBetween(0, BackupDestination.MaxDeleteAfterDays);

        When(x => x.Provider == BackupProvider.StorageConnector, () =>
        {
            RuleFor(x => x.ConnectorId).NotNull().WithMessage("Choose the storage backups go to.");
        });

        When(x => x.Provider != BackupProvider.StorageConnector, () =>
        {
            RuleFor(x => x.KeyId).NotEmpty().WithMessage("The OAuth client ID from the app you registered.");
        });

        RuleFor(x => x.KeyId).MaximumLength(BackupDestination.KeyIdMaxLength);
        RuleFor(x => x.Secret).MaximumLength(1024);
    }
}

/// <summary>The folders backups go under, written one way.</summary>
public static partial class BackupFolders
{
    public const string Default = "medicore-backups";

    /// <summary>Where backups go in the platform's own storage: beside the clinics' folder, in the default connector's bucket.</summary>
    public const string PlatformStorage = "backups";

    /// <summary><c>/MediCore Backups/</c> is refused; <c> /medicore-backups/ </c> becomes <c>medicore-backups</c>. Null when not a folder.</summary>
    public static string? Normalise(string? folder)
    {
        var trimmed = (folder ?? string.Empty).Trim().Trim('/');
        if (trimmed.Length == 0)
        {
            return Default;
        }

        return trimmed.Length <= BackupDestination.FolderMaxLength
               && FolderPattern().IsMatch(trimmed)
               && !trimmed.Split('/').Any(part => part is "." or "..")
            ? trimmed
            : null;
    }

    [GeneratedRegex("^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$")]
    private static partial Regex FolderPattern();
}
