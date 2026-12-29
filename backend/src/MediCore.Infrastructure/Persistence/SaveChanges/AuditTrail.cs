using System.Collections.Concurrent;
using System.Reflection;
using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Json;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace MediCore.Infrastructure.Persistence.SaveChanges;

/// <summary>
/// Captures old/new diffs of [Audited] entities before a save and turns them into AuditLogs rows
/// (diff + redaction ported from NSS). Secrets never reach the log: [Sensitive] properties and
/// well-known secret names are written as "***".
/// </summary>
internal sealed class AuditTrail
{
    public const string Redacted = "***";

    /// <summary>Columns that are bookkeeping, not business data.</summary>
    private static readonly HashSet<string> Ignored = new(StringComparer.Ordinal)
    {
        nameof(IAuditable.CreatedAt), nameof(IAuditable.CreatedBy), nameof(IAuditable.UpdatedAt), nameof(IAuditable.UpdatedBy),
        nameof(ISoftDelete.DeletedAt), nameof(ISoftDelete.DeletedBy), nameof(IHasRowVersion.RowVersion),
    };

    /// <summary>Redacted by name even without [Sensitive] (defence in depth).</summary>
    private static readonly string[] SecretNames = ["password", "secret", "tokenhash", "securitystamp", "apikey"];

    private static readonly ConcurrentDictionary<Type, (bool Audited, string Module)> AuditedTypes = new();

    private readonly List<Pending> _pending;

    private AuditTrail(List<Pending> pending) => _pending = pending;

    public bool IsEmpty => _pending.Count == 0;

    /// <summary>True when an inserted row needs its database-generated key before it can be logged.</summary>
    public bool NeedsGeneratedKeys => _pending.Any(p => p.Entry.State == EntityState.Added);

    public static AuditTrail Capture(ChangeTracker tracker)
    {
        var pending = new List<Pending>();
        foreach (var entry in tracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted)
                || entry.Entity is AuditLog
                || !IsAudited(entry.Entity.GetType(), out var module))
            {
                continue;
            }

            var isSoftDelete = entry.State == EntityState.Modified
                && entry.Entity is ISoftDelete
                && entry.Property(nameof(ISoftDelete.IsDeleted)) is { IsModified: true, CurrentValue: true };

            if (entry.State == EntityState.Added)
            {
                pending.Add(new Pending(entry, module, AuditActions.Created, null, null));
            }
            else if (entry.State == EntityState.Deleted || isSoftDelete)
            {
                pending.Add(new Pending(entry, module, AuditActions.Deleted, Snapshot(entry, original: true), null));
            }
            else
            {
                var (before, after) = Diff(entry);
                if (after.Count > 0)
                {
                    pending.Add(new Pending(entry, module, AuditActions.Updated, before, after));
                }
            }
        }

        return new AuditTrail(pending);
    }

    public IEnumerable<AuditLog> Build(ICurrentUser user, DateTime now) =>
        _pending.Select(p => new AuditLog(
            now,
            user.UserId,
            user.UserName,
            p.Action,
            p.Module,
            p.Entry.Metadata.ClrType.Name,
            KeyOf(p.Entry),
            p.Old is null ? null : JsonSerializer.Serialize(p.Old, MediCoreJson.Default),
            Serialize(p.Action == AuditActions.Created ? Snapshot(p.Entry, original: false) : p.New),
            user.IpAddress,
            user.UserAgent,
            user.CorrelationId));

    private static string? Serialize(Dictionary<string, object?>? values) =>
        values is null ? null : JsonSerializer.Serialize(values, MediCoreJson.Default);

    private static (Dictionary<string, object?> Before, Dictionary<string, object?> After) Diff(EntityEntry entry)
    {
        var before = new Dictionary<string, object?>(StringComparer.Ordinal);
        var after = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var property in AuditableProperties(entry).Where(p => p.IsModified))
        {
            if (Equals(property.OriginalValue, property.CurrentValue))
            {
                continue;
            }

            var name = JsonName(property.Metadata.Name);
            var sensitive = IsSensitive(property.Metadata.PropertyInfo, property.Metadata.Name);
            before[name] = sensitive ? Redacted : property.OriginalValue;
            after[name] = sensitive ? Redacted : property.CurrentValue;
        }

        return (before, after);
    }

    private static Dictionary<string, object?> Snapshot(EntityEntry entry, bool original)
    {
        var values = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var property in AuditableProperties(entry))
        {
            var value = original ? property.OriginalValue : property.CurrentValue;
            values[JsonName(property.Metadata.Name)] = value is not null && IsSensitive(property.Metadata.PropertyInfo, property.Metadata.Name) ? Redacted : value;
        }

        return values;
    }

    private static IEnumerable<PropertyEntry> AuditableProperties(EntityEntry entry) =>
        entry.Properties.Where(p =>
            !Ignored.Contains(p.Metadata.Name)
            && p.Metadata.PropertyInfo?.GetCustomAttribute<NotAuditedAttribute>() is null
            && !p.Metadata.IsShadowProperty());

    /// <summary>
    /// [Sensitive] always redacts. The name-based net catches secrets nobody annotated, but never
    /// a flag: a boolean like MustChangePassword cannot hold a secret and hiding it loses history.
    /// </summary>
    private static bool IsSensitive(PropertyInfo? property, string name)
    {
        if (property?.GetCustomAttribute<SensitiveAttribute>() is not null)
        {
            return true;
        }

        var type = property is null ? null : Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        return type != typeof(bool) && SecretNames.Any(secret => name.Contains(secret, StringComparison.OrdinalIgnoreCase));
    }

    private static string? KeyOf(EntityEntry entry)
    {
        var key = entry.Metadata.FindPrimaryKey();
        if (key is null)
        {
            return null;
        }

        return string.Join(",", key.Properties.Select(p => Convert.ToString(entry.Property(p.Name).CurrentValue, System.Globalization.CultureInfo.InvariantCulture)));
    }

    private static bool IsAudited(Type type, out string module)
    {
        var info = AuditedTypes.GetOrAdd(type, t =>
        {
            var attribute = t.GetCustomAttribute<AuditedAttribute>(inherit: true);
            var fallback = t.Namespace?.Split('.').LastOrDefault() ?? t.Name;
            return (attribute is not null, attribute?.Module ?? fallback);
        });
        module = info.Module;
        return info.Audited;
    }

    private static string JsonName(string name) => char.ToLowerInvariant(name[0]) + name[1..];

    private sealed record Pending(EntityEntry Entry, string Module, string Action, Dictionary<string, object?>? Old, Dictionary<string, object?>? New);
}
