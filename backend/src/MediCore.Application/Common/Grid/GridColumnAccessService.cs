using System.Globalization;
using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Common.Grid;

/// <summary>
/// Per-user grid column settings merged over an admin-set system default (ported from
/// BackOffice-Web's GridColumnAccess via NSS). Both live in UserPreferences under
/// <c>grid:{gridId}</c>; a user row holds only values that differ from the default, read
/// null-coalesced, so later admin changes still flow through to users who never touched them.
/// Columns the caller may not see (permission-gated) are never listed (G-2).
/// </summary>
public sealed class GridColumnAccessService(
    IAppDbContext db,
    GridRegistry registry,
    ICurrentUser currentUser,
    ICurrentPermissions currentPermissions,
    IAuditWriter audit,
    TimeProvider time)
{
    public const int MaxColumnsPerSave = 500;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static string PreferenceKey(string gridId) => $"grid:{gridId}";

    public async Task<GridColumnAccessDto> GetMineAsync(string gridId, CancellationToken cancellationToken = default)
    {
        var definition = registry.Get(gridId);
        var visible = await VisibleAsync(definition, cancellationToken);
        var (defaults, mine) = await LoadAsync(gridId, RequireUserId(), cancellationToken);
        return Build(definition, visible, defaults, mine);
    }

    public async Task<GridVersionDto> GetMyVersionAsync(string gridId, CancellationToken cancellationToken = default)
    {
        registry.Get(gridId);
        var (defaults, mine) = await LoadAsync(gridId, RequireUserId(), cancellationToken);
        var version = defaults is null && mine is null
            ? "none"
            : string.Create(CultureInfo.InvariantCulture, $"{defaults?.UpdatedAt.Ticks ?? 0}.{mine?.UpdatedAt.Ticks ?? 0}");
        return new GridVersionDto(gridId, version);
    }

    public async Task<SavedCountDto> SaveMineAsync(SaveMyColumnsRequest request, CancellationToken cancellationToken = default)
    {
        var definition = registry.Get(request.GridId);
        EnsureNotTooMany(request.Columns);
        var userId = RequireUserId();
        var visible = await VisibleAsync(definition, cancellationToken);
        var (defaults, mine) = await LoadAsync(definition.Id, userId, cancellationToken);
        var baseline = Parse(defaults);

        // Store only what differs from the inherited value (default row, else the definition).
        var stored = new List<ColumnSetting>();
        foreach (var item in request.Columns.Where(c => visible.Contains(c.Field)))
        {
            var column = definition.ColumnsByField[item.Field];
            baseline.TryGetValue(item.Field, out var inherited);
            var setting = new ColumnSetting
            {
                Field = item.Field,
                AllowedToView = NullIfSame(item.AllowedToView, inherited?.AllowedToView ?? !column.HiddenByDefault),
                Width = NullIfSame(item.Width, inherited?.Width),
                SortOrder = NullIfSame(item.SortOrder, inherited?.SortOrder),
                AggregateType = NullIfSame(item.AggregateType, inherited?.AggregateType),
                IsPinned = NullIfSame(item.IsPinned, inherited?.IsPinned ?? false),
            };
            if (setting.AllowedToView is not null || setting.Width is not null || setting.SortOrder is not null
                || setting.AggregateType is not null || setting.IsPinned is not null)
            {
                stored.Add(setting);
            }
        }

        Upsert(mine, userId, definition.Id, stored);
        await db.SaveChangesAsync(cancellationToken);
        return new SavedCountDto(request.Columns.Count);
    }

    public async Task<ResetDto> ResetMineAsync(string gridId, CancellationToken cancellationToken = default)
    {
        registry.Get(gridId);
        var userId = RequireUserId();
        var key = PreferenceKey(gridId);
        await db.UserPreferences.Where(p => p.UserId == userId && p.Key == key).ExecuteDeleteAsync(cancellationToken);
        return new ResetDto(true);
    }

    public async Task<GridColumnAccessDto> GetDefaultAsync(string gridId, CancellationToken cancellationToken = default)
    {
        var definition = registry.Get(gridId);
        var visible = await VisibleAsync(definition, cancellationToken);
        var defaults = await FindAsync(null, gridId, cancellationToken);
        return Build(definition, visible, defaults, mine: null);
    }

    public async Task<SavedCountDto> SaveDefaultAsync(string gridId, SaveDefaultColumnsRequest request, CancellationToken cancellationToken = default)
    {
        var definition = registry.Get(gridId);
        EnsureNotTooMany(request.Columns);
        var defaults = await FindAsync(null, gridId, cancellationToken);
        var before = defaults?.Value;

        var stored = request.Columns
            .Where(c => definition.ColumnsByField.ContainsKey(c.Field))
            .Select(item =>
            {
                var column = definition.ColumnsByField[item.Field];
                return new ColumnSetting
                {
                    Field = item.Field,
                    AllowedToView = NullIfSame(item.AllowedToView, !column.HiddenByDefault),
                    Width = item.Width,
                    SortOrder = item.SortOrder,
                    AggregateType = item.AggregateType,
                    IsPinned = NullIfSame(item.IsPinned, false),
                };
            })
            .ToList();

        var saved = Upsert(defaults, null, gridId, stored);
        audit.Log(new AuditEvent(AuditActions.GridDefaultsChanged, "Settings")
        {
            EntityName = nameof(UserPreference),
            RecordId = gridId,
            OldValues = before is null ? null : JsonSerializer.Deserialize<object>(before, Json),
            NewValues = JsonSerializer.Deserialize<object>(saved.Value, Json),
        });
        await db.SaveChangesAsync(cancellationToken);
        return new SavedCountDto(request.Columns.Count);
    }

    public async Task<ResetDto> ResetDefaultAsync(string gridId, CancellationToken cancellationToken = default)
    {
        registry.Get(gridId);
        var defaults = await FindAsync(null, gridId, cancellationToken);
        if (defaults is not null)
        {
            db.UserPreferences.Remove(defaults);
            audit.Log(new AuditEvent(AuditActions.GridDefaultsChanged, "Settings")
            {
                EntityName = nameof(UserPreference),
                RecordId = gridId,
                OldValues = JsonSerializer.Deserialize<object>(defaults.Value, Json),
            });
            await db.SaveChangesAsync(cancellationToken);
        }

        return new ResetDto(true);
    }

    private static GridColumnAccessDto Build(GridDefinition definition, IReadOnlySet<string> visible, UserPreference? defaults, UserPreference? mine)
    {
        var defaultSettings = Parse(defaults);
        var userSettings = Parse(mine);
        var columns = new List<GridColumnAccessItemDto>();
        foreach (var column in definition.Columns.Where(c => visible.Contains(c.Field)))
        {
            defaultSettings.TryGetValue(column.Field, out var d);
            userSettings.TryGetValue(column.Field, out var u);
            columns.Add(new GridColumnAccessItemDto
            {
                Field = column.Field,
                AllowedToView = u?.AllowedToView ?? d?.AllowedToView ?? !column.HiddenByDefault,
                DisplayName = column.DisplayName,
                SortOrder = u?.SortOrder ?? d?.SortOrder,
                Width = u?.Width ?? d?.Width,
                AggregateType = u?.AggregateType ?? d?.AggregateType,
                IsPinned = u?.IsPinned ?? d?.IsPinned,
                DataType = column.Type.WireTypeName(),
                Filterable = column.Filterable,
                Sortable = column.Sortable,
                Exportable = column.Exportable,
                Aggregate = column.Aggregate == GridAggregate.None ? null : column.Aggregate.ToString().ToLowerInvariant(),
            });
        }

        DateTime? lastModified = (defaults?.UpdatedAt, mine?.UpdatedAt) switch
        {
            (null, null) => null,
            (var a, null) => a,
            (null, var b) => b,
            (var a, var b) => a > b ? a : b,
        };

        return new GridColumnAccessDto
        {
            GridId = definition.Id,
            Columns = columns,
            DefaultSort = new GridSortDto(definition.DefaultSort.Column, definition.DefaultSort.Direction),
            MaxPageSize = definition.MaxPageSize,
            MaxExportRows = definition.MaxExportRows,
            Exportable = definition.Exportable,
            LastModified = lastModified,
        };
    }

    private UserPreference Upsert(UserPreference? existing, int? userId, string gridId, List<ColumnSetting> columns)
    {
        var json = JsonSerializer.Serialize(new StoredGridSettings(columns), Json);
        var now = time.GetUtcNow().UtcDateTime;
        if (existing is null)
        {
            existing = new UserPreference(userId, PreferenceKey(gridId), json, now);
            db.UserPreferences.Add(existing);
        }
        else
        {
            existing.SetValue(json, now);
        }

        return existing;
    }

    private async Task<(UserPreference? Defaults, UserPreference? Mine)> LoadAsync(string gridId, int userId, CancellationToken cancellationToken)
    {
        var key = PreferenceKey(gridId);
        var rows = await db.UserPreferences
            .Where(p => p.Key == key && (p.UserId == null || p.UserId == userId))
            .ToListAsync(cancellationToken);
        return (rows.FirstOrDefault(p => p.UserId is null), rows.FirstOrDefault(p => p.UserId == userId));
    }

    private Task<UserPreference?> FindAsync(int? userId, string gridId, CancellationToken cancellationToken)
    {
        var key = PreferenceKey(gridId);
        return db.UserPreferences.FirstOrDefaultAsync(p => p.Key == key && p.UserId == userId, cancellationToken);
    }

    private async Task<IReadOnlySet<string>> VisibleAsync(GridDefinition definition, CancellationToken cancellationToken)
    {
        var permissions = await currentPermissions.GetAsync(cancellationToken);
        if (!definition.CanView(permissions))
        {
            throw new ForbiddenException($"You do not have permission to view '{definition.Id}'.");
        }

        return GridService.VisibleFields(definition, permissions);
    }

    private static Dictionary<string, ColumnSetting> Parse(UserPreference? preference)
    {
        if (preference is null)
        {
            return new Dictionary<string, ColumnSetting>(StringComparer.Ordinal);
        }

        try
        {
            var stored = JsonSerializer.Deserialize<StoredGridSettings>(preference.Value, Json);
            return (stored?.Columns ?? []).GroupBy(c => c.Field, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Last(), StringComparer.Ordinal);
        }
        catch (JsonException)
        {
            // A corrupt preference must never break the grid; it behaves as "no settings".
            return new Dictionary<string, ColumnSetting>(StringComparer.Ordinal);
        }
    }

    private static void EnsureNotTooMany(IReadOnlyCollection<ColumnSetting> columns)
    {
        if (columns.Count > MaxColumnsPerSave)
        {
            throw ValidationFailedException.ForField("columns", $"At most {MaxColumnsPerSave} columns can be saved.");
        }
    }

    private int RequireUserId() =>
        currentUser.UserId ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Authentication required.");

    private static T? NullIfSame<T>(T? value, T? inherited)
        where T : struct => value is null || Nullable.Equals(value, inherited) ? null : value;

    private static string? NullIfSame(string? value, string? inherited) =>
        value is null || string.Equals(value, inherited, StringComparison.Ordinal) ? null : value;

    private sealed record StoredGridSettings(IReadOnlyList<ColumnSetting> Columns);
}
