using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Json;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform;

public sealed class PlatformAudit(IPlatformDbContext db, ICurrentPlatformUser current, TimeProvider time) : IPlatformAudit
{
    public void Log(string action, Clinic? clinic = null, object? details = null, int? userId = null, string? userEmail = null) =>
        db.PlatformAudit.Add(new PlatformAuditEntry(
            time.GetUtcNow().UtcDateTime,
            userId ?? current.UserId,
            userEmail ?? current.Email ?? "system",
            action,
            clinic?.Id,
            clinic?.Code,
            details is null ? null : JsonSerializer.Serialize(details, MediCoreJson.Default),
            current.IpAddress));
}

/// <summary>The platform's calendar: the UK's, where MediCore is run.</summary>
public static class PlatformClock
{
    private static readonly TimeZoneInfo Zone = FindZone();

    public static DateOnly Today(TimeProvider time) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(time.GetUtcNow().UtcDateTime, Zone));

    private static TimeZoneInfo FindZone()
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById("Asia/Karachi");
        }
        catch (TimeZoneNotFoundException)
        {
            return TimeZoneInfo.Utc;
        }
    }
}
