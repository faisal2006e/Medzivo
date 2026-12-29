using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Domain.Settings;

namespace MediCore.Infrastructure.Time;

/// <summary>UTC now plus the business calendar from the Regional.TimeZone setting.</summary>
public sealed class BusinessClock(TimeProvider time, ISettingsService settings) : IBusinessClock
{
    public DateTime UtcNow => time.GetUtcNow().UtcDateTime;

    public Task<DateOnly> TodayAsync(CancellationToken cancellationToken = default) => ToBusinessDateAsync(UtcNow, cancellationToken);

    public async Task<DateOnly> ToBusinessDateAsync(DateTime utc, CancellationToken cancellationToken = default)
    {
        return BusinessTime.ToBusinessDate(utc, await TimeZoneAsync(cancellationToken));
    }

    public async Task<TimeZoneInfo> TimeZoneAsync(CancellationToken cancellationToken = default) =>
        BusinessTime.Resolve((await settings.GetAsync<RegionalSettings>(cancellationToken)).TimeZone);
}
