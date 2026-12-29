using System.Globalization;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform.Backups;

/// <summary>
/// When backups are due (docs/25 §3): at the same times every day, starting from the first. The
/// interval divides a day, so the times never drift — the operator can say "at one, nine and five"
/// and mean it every day.
/// </summary>
public static class BackupSchedule
{
    /// <summary>The intervals that divide a day; anything else would drift from one day to the next.</summary>
    public static readonly IReadOnlyList<int> Intervals = [1, 2, 3, 4, 6, 8, 12, 24];

    /// <summary>How long a failed scheduled backup waits before it is tried again, and how many times it is.</summary>
    public static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(15);

    public const int Attempts = 3;

    public const int DefaultEveryHours = 8;
    public const string DefaultFirstAtUtc = "01:00";

    public static TimeSpan Every(BackupSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        return TimeSpan.FromHours(Intervals.Contains(settings.EveryHours) ? settings.EveryHours : DefaultEveryHours);
    }

    public static TimeSpan FirstAt(BackupSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        return TryTime(settings.FirstAtUtc) ?? TimeSpan.FromHours(1);
    }

    /// <summary>The most recent time a backup was due, at or before <paramref name="nowUtc"/>.</summary>
    public static DateTime LatestSlot(DateTime nowUtc, BackupSettings settings)
    {
        var every = Every(settings);
        var anchor = DateTime.SpecifyKind(nowUtc.Date, DateTimeKind.Utc) + FirstAt(settings);
        if (anchor > nowUtc)
        {
            anchor -= TimeSpan.FromDays(1);
        }

        var steps = (nowUtc - anchor).Ticks / every.Ticks;
        return anchor + TimeSpan.FromTicks(every.Ticks * steps);
    }

    public static DateTime NextSlot(DateTime nowUtc, BackupSettings settings) => LatestSlot(nowUtc, settings) + Every(settings);

    /// <summary>The day's run times, UTC, earliest first: <c>["01:00", "09:00", "17:00"]</c>.</summary>
    public static IReadOnlyList<string> TimesUtc(BackupSettings settings)
    {
        var every = Every(settings);
        var first = FirstAt(settings);
        return [.. Enumerable.Range(0, (int)(TimeSpan.FromDays(1) / every))
            .Select(step => TimeSpan.FromTicks((first.Ticks + (every.Ticks * step)) % TimeSpan.TicksPerDay))
            .Order()
            .Select(time => time.ToString(@"hh\:mm", CultureInfo.InvariantCulture))];
    }

    /// <summary>A time of day, <c>HH:mm</c>, 00:00 to 23:59; null otherwise.</summary>
    public static TimeSpan? TryTime(string? value) =>
        value is { Length: 5 }
        && TimeSpan.TryParseExact(value, @"hh\:mm", CultureInfo.InvariantCulture, out var at)
        && at < TimeSpan.FromDays(1)
            ? at
            : null;

    /// <summary>
    /// Where a run's files go: <c>{folder}/{yyyy}/{MM}/{yyyy-MM-dd-HHmm}Z</c>, with <c>-manual</c>
    /// for "Back up now" — so two runs never share a folder, and a month of them sorts by name.
    /// </summary>
    public static string PrefixFor(string folder, DateTime at, BackupTrigger trigger) =>
        string.Create(
            CultureInfo.InvariantCulture,
            $"{folder.Trim('/')}/{at:yyyy}/{at:MM}/{at:yyyy-MM-dd-HHmm}Z{(trigger == BackupTrigger.Manual ? "-manual" : string.Empty)}");

    /// <summary>An item's path within its run: the platform at the top, each clinic under <c>clinics/</c>.</summary>
    public static string PathFor(string prefix, BackupItem item) =>
        item.Kind == BackupItemKind.PlatformDatabase ? $"{prefix}/{item.FileName}" : $"{prefix}/clinics/{item.FileName}";
}
