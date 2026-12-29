using System.Text.Json;
using System.Text.Json.Serialization;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.Application.Features.Settings;

/// <summary>The typed settings groups, keyed by their API/route name.</summary>
public static class SettingsGroups
{
    public static IReadOnlyDictionary<string, Type> All { get; } = new Dictionary<string, Type>(StringComparer.OrdinalIgnoreCase)
    {
        ["business"] = typeof(BusinessSettings),
        ["regional"] = typeof(RegionalSettings),
        ["security"] = typeof(SecuritySettings),
    };

    /// <summary>The <c>Settings.Key</c> column value for a group type (its <see cref="ISettingsGroup.Key"/>).</summary>
    public static string StorageKey(Type groupType) =>
        (string)groupType.GetProperty(nameof(ISettingsGroup.Key))!.GetValue(null)!;

    public static JsonSerializerOptions Json { get; } = CreateJson();

    private static JsonSerializerOptions CreateJson()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        return options;
    }
}

/// <summary>
/// Typed, validated, cached, audited settings (docs/01 §4: business rules live in the Settings
/// table). A missing row or property falls back to the defaults declared on the group record.
/// </summary>
public sealed class SettingsService(
    IAppDbContext db,
    IMemoryCache cache,
    IServiceProvider services,
    IAuditWriter audit,
    ICurrentUser currentUser,
    TimeProvider time,
    ITenantContext tenant) : ISettingsService
{
    /// <summary>Per clinic (docs/20 §4); empty scope with one clinic per installation.</summary>
    private string CachePrefix => tenant.Scope + "settings:";

    public async Task<T> GetAsync<T>(CancellationToken cancellationToken = default)
        where T : class, ISettingsGroup, new() =>
        (T)await GetAsync(typeof(T), cancellationToken);

    public async Task<object> GetAsync(Type groupType, CancellationToken cancellationToken = default)
    {
        var key = SettingsGroups.StorageKey(groupType);
        if (cache.TryGetValue(CachePrefix + key, out var cached) && cached is not null)
        {
            return cached;
        }

        var json = await db.Settings.AsNoTracking().Where(s => s.Key == key).Select(s => s.Value).SingleOrDefaultAsync(cancellationToken);
        var value = Deserialize(groupType, json);
        cache.Set(CachePrefix + key, value, TimeSpan.FromMinutes(30));
        return value;
    }

    public async Task<IReadOnlyDictionary<string, object>> GetAllAsync(CancellationToken cancellationToken = default)
    {
        var result = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var (name, type) in SettingsGroups.All)
        {
            result[name] = await GetAsync(type, cancellationToken);
        }

        return result;
    }

    public Task<object> GetGroupAsync(string group, CancellationToken cancellationToken = default) =>
        GetAsync(ResolveGroup(group), cancellationToken);

    public async Task<object> UpdateGroupAsync(string group, JsonElement body, CancellationToken cancellationToken = default)
    {
        var type = ResolveGroup(group);
        object value;
        try
        {
            value = body.Deserialize(type, SettingsGroups.Json) ?? throw ValidationFailedException.ForField(group, "A settings object is required.");
        }
        catch (JsonException ex)
        {
            throw ValidationFailedException.ForField(ex.Path?.TrimStart('$', '.') is { Length: > 0 } path ? path : group, "The value has the wrong type.");
        }

        // The logo is a stored file, changed only through its own endpoint — never a path in a PUT.
        if (value is BusinessSettings business)
        {
            value = business with { LogoPath = (await GetAsync<BusinessSettings>(cancellationToken)).LogoPath };
        }

        return await SaveAsync(type, value, cancellationToken);
    }

    /// <summary>Replaces a whole group from code (the logo endpoint) — validated, audited and re-cached like a PUT.</summary>
    public async Task<T> ReplaceAsync<T>(T value, CancellationToken cancellationToken = default)
        where T : class, ISettingsGroup, new() =>
        (T)await SaveAsync(typeof(T), value, cancellationToken);

    private async Task<object> SaveAsync(Type type, object value, CancellationToken cancellationToken)
    {
        Validate(type, value);

        var key = SettingsGroups.StorageKey(type);
        var before = await GetAsync(type, cancellationToken);
        var json = JsonSerializer.Serialize(value, type, SettingsGroups.Json);
        var now = time.GetUtcNow().UtcDateTime;
        var row = await db.Settings.SingleOrDefaultAsync(s => s.Key == key, cancellationToken);
        if (row is null)
        {
            db.Settings.Add(new Setting(key, json, now, currentUser.UserId));
        }
        else
        {
            row.SetValue(json, now, currentUser.UserId);
        }

        audit.Log(new AuditEvent(AuditActions.SettingsChanged, "Settings") { EntityName = nameof(Setting), RecordId = key, OldValues = before, NewValues = value });
        await db.SaveChangesAsync(cancellationToken);
        cache.Remove(CachePrefix + key);
        return value;
    }

    public void Invalidate()
    {
        foreach (var type in SettingsGroups.All.Values)
        {
            cache.Remove(CachePrefix + SettingsGroups.StorageKey(type));
        }
    }

    private void Validate(Type type, object value)
    {
        if (services.GetService(typeof(IValidator<>).MakeGenericType(type)) is not IValidator validator)
        {
            return;
        }

        var result = validator.Validate(new ValidationContext<object>(value));
        if (!result.IsValid)
        {
            throw new ValidationFailedException(result.Errors
                .GroupBy(e => char.ToLowerInvariant(e.PropertyName[0]) + e.PropertyName[1..])
                .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).ToArray(), StringComparer.Ordinal));
        }
    }

    private static object Deserialize(Type type, string? json)
    {
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                var value = JsonSerializer.Deserialize(json, type, SettingsGroups.Json);
                if (value is not null)
                {
                    return value;
                }
            }
            catch (JsonException)
            {
                // A corrupt row must not take the system down; the defaults apply until it is re-saved.
            }
        }

        return Activator.CreateInstance(type)!;
    }

    private static Type ResolveGroup(string group) =>
        SettingsGroups.All.TryGetValue(group, out var type)
            ? type
            : throw new NotFoundException($"There is no settings group '{group}'.");
}

public static class SettingsServiceRegistration
{
    public static IServiceCollection AddSettings(this IServiceCollection services)
    {
        services.AddScoped<SettingsService>();
        services.AddScoped<ISettingsService>(sp => sp.GetRequiredService<SettingsService>());
        return services;
    }
}
