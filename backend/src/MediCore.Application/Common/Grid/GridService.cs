using System.Collections.Concurrent;
using System.Globalization;
using System.Linq.Expressions;
using System.Reflection;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Common.Grid;

/// <summary>
/// Runs a grid query end to end: permission, paging caps, parameters, filters, search, counts,
/// sort, lean projection. One engine behind every list endpoint.
/// </summary>
public sealed class GridService(
    IAppDbContext db,
    GridRegistry registry,
    ICurrentUser currentUser,
    ICurrentPermissions currentPermissions,
    ISettingsService settings,
    TimeProvider time)
{
    public async Task<GridResult> QueryAsync(string gridId, GridRequest request, CancellationToken cancellationToken = default)
    {
        var definition = registry.Get(gridId);
        var permissions = await currentPermissions.GetAsync(cancellationToken);

        // Re-checked here although the endpoint is guarded: exports and future callers may not
        // come through the HTTP permission filter.
        if (!definition.CanView(permissions))
        {
            throw new ForbiddenException($"You do not have permission to view '{gridId}'.");
        }

        if (request.Export)
        {
            if (!definition.Exportable)
            {
                throw new ValidationFailedException(ErrorCodes.ValidationError, $"Grid '{gridId}' cannot be exported.");
            }

            if (!permissions.Has(definition.ExportPermission))
            {
                throw new ForbiddenException($"Exporting requires the '{definition.ExportPermission}' permission.");
            }
        }

        var caller = new GridCaller(currentUser.UserId, permissions);
        var regional = await settings.GetAsync<RegionalSettings>(cancellationToken);
        var zone = BusinessTime.Resolve(regional.TimeZone);
        return await definition.RunAsync(this, request, caller, zone, cancellationToken);
    }

    /// <summary>Columns the caller may see, in definition order.</summary>
    public static IReadOnlySet<string> VisibleFields(GridDefinition definition, RolePermissionSet permissions) =>
        definition.Columns
            .Where(c => c.RequiresPermission is null || permissions.Has(c.RequiresPermission))
            .Select(c => c.Field)
            .ToHashSet(StringComparer.Ordinal);

    internal async Task<GridResult> RunAsync<TRow>(GridDefinition<TRow> definition, GridRequest request, GridCaller caller, TimeZoneInfo zone, CancellationToken cancellationToken)
        where TRow : class, new()
    {
        var visible = VisibleFields(definition, caller.Permissions);
        var (offset, size) = Window(definition, request);
        var sort = ResolveSort(definition, request, visible);
        var parameters = ParseParams(definition, request.Extra);
        var parsed = FilterParser.Parse(request.Filters, definition, visible);

        var utcNow = time.GetUtcNow().UtcDateTime;
        var context = new GridSourceContext(db, caller, parameters, utcNow)
        {
            BusinessToday = BusinessTime.ToBusinessDate(utcNow, zone),
            BusinessZone = zone,
        };
        var query = definition.Source(context);
        foreach (var (name, value) in parameters)
        {
            if (definition.ColumnsByField.ContainsKey(name))
            {
                query = GridQueryBuilder.ApplyEquals(query, definition, name, value);
            }
        }

        var baseQuery = query;
        DateTime DayStartUtc(DateOnly day) => BusinessTime.DayStartUtc(day, zone);
        query = GridQueryBuilder.ApplyFilters(query, definition, parsed.Groups, DayStartUtc);
        query = await GridQueryBuilder.ApplySearchAsync(query, definition, request.SearchText, visible, context, cancellationToken);

        var narrowed = parsed.Groups.Count > 0 || !string.IsNullOrWhiteSpace(request.SearchText);
        var recordsFiltered = await query.CountAsync(cancellationToken);
        var totalRecords = narrowed ? await baseQuery.CountAsync(cancellationToken) : recordsFiltered;

        var fields = Projection(definition, request, visible);
        var page = GridQueryBuilder.ApplySort(query, definition, sort).Skip(offset).Take(size);
        var rows = await GridQueryBuilder.ApplyProjection(page, definition, fields).ToListAsync(cancellationToken);

        var getters = fields.Select(f => (Field: f, Get: Getters<TRow>.For(definition.FindProperty(f)!))).ToArray();
        var data = rows
            .Select(row => (IReadOnlyDictionary<string, object?>)getters.ToDictionary(g => g.Field, g => g.Get(row), StringComparer.Ordinal))
            .ToList();

        return new GridResult
        {
            Data = data,
            TotalRecords = totalRecords,
            RecordsFiltered = recordsFiltered,
            CurrentPage = (offset / size) + 1,
            PageSize = size,
            IgnoredFilters = parsed.Ignored.Count > 0 ? parsed.Ignored : null,
        };
    }

    private static (int Offset, int Size) Window(GridDefinition definition, GridRequest request)
    {
        if (request.StartRow < 0)
        {
            throw ValidationFailedException.ForField("startRow", "startRow cannot be negative.");
        }

        var size = request.EndRow - request.StartRow;
        var max = request.Export ? definition.MaxExportRows : definition.MaxPageSize;
        if (size <= 0 || size > max)
        {
            throw new ValidationFailedException(
                ErrorCodes.GridPageTooLarge,
                size <= 0 ? "endRow must be greater than startRow." : $"A page may hold at most {max} rows.",
                meta: new Dictionary<string, object?> { ["requested"] = size, ["max"] = max });
        }

        return (request.StartRow, size);
    }

    private static GridSort ResolveSort(GridDefinition definition, GridRequest request, IReadOnlySet<string> visible)
    {
        var direction = string.IsNullOrWhiteSpace(request.SortDirection)
            ? null
            : request.SortDirection.Trim().ToLowerInvariant();
        if (direction is not (null or GridSort.Ascending or GridSort.Descending))
        {
            throw ValidationFailedException.ForField("sortDirection", "sortDirection must be 'asc' or 'desc'.");
        }

        if (string.IsNullOrWhiteSpace(request.SortColumn))
        {
            return direction is null ? definition.DefaultSort : definition.DefaultSort with { Direction = direction };
        }

        var column = request.SortColumn.Trim();
        if (!visible.Contains(column) || !definition.ColumnsByField.TryGetValue(column, out var def) || !def.Sortable)
        {
            throw new ValidationFailedException(
                ErrorCodes.GridColumnNotAllowed,
                $"Cannot sort grid '{definition.Id}' by '{column}'.",
                meta: FilterParser.Meta(definition, column));
        }

        return new GridSort(column, direction ?? GridSort.Ascending);
    }

    /// <summary>
    /// Lean columns (WEB-316): the requested columns intersected with what the caller may see
    /// (exportable ones when exporting), with the id and always-include columns added. No
    /// usable request → every permitted column.
    /// </summary>
    private static List<string> Projection(GridDefinition definition, GridRequest request, IReadOnlySet<string> visible)
    {
        var permitted = definition.Columns
            .Where(c => visible.Contains(c.Field) && (!request.Export || c.Exportable))
            .Select(c => c.Field)
            .ToList();

        var requested = string.IsNullOrWhiteSpace(request.Columns)
            ? []
            : request.Columns.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToHashSet(StringComparer.Ordinal);

        var chosen = requested.Count == 0 ? permitted : permitted.Where(requested.Contains).ToList();
        if (chosen.Count == 0)
        {
            chosen = permitted;
        }

        var always = definition.Columns.Where(c => (c.AlwaysInclude || c.Field == "id") && visible.Contains(c.Field)).Select(c => c.Field);
        return always.Concat(chosen).Distinct(StringComparer.Ordinal).ToList();
    }

    private static Dictionary<string, object> ParseParams(GridDefinition definition, IReadOnlyDictionary<string, string?> raw)
    {
        var result = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var (name, param) in definition.Params)
        {
            var value = raw.FirstOrDefault(p => string.Equals(p.Key, name, StringComparison.OrdinalIgnoreCase)).Value;
            if (string.IsNullOrWhiteSpace(value))
            {
                if (param.Required)
                {
                    throw ValidationFailedException.ForField(name, $"The '{name}' parameter is required.");
                }

                continue;
            }

            // A text parameter naming an enum column is parsed as that enum's name (e.g. ?status=draft).
            Type? enumType = null;
            if (definition.ColumnsByField.TryGetValue(name, out var column) && column.Type == GridColumnType.Enum)
            {
                var propertyType = definition.FindProperty(name)!.PropertyType;
                enumType = Nullable.GetUnderlyingType(propertyType) ?? propertyType;
            }

            object? parsed = param.Type switch
            {
                GridParamType.Number => decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) ? n : null,
                GridParamType.Boolean => bool.TryParse(value, out var b) ? b : null,
                GridParamType.Date => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null,
                GridParamType.Uuid => Guid.TryParse(value, out var g) ? g : null,
                _ when enumType is not null => FilterParser.TryParseEnum(enumType, value, out var e) ? e : null,
                _ => value.Trim(),
            };

            result[name] = parsed ?? throw ValidationFailedException.ForField(name, $"'{value}' is not a valid {param.Type.ToString().ToLowerInvariant()} for '{name}'.");
        }

        return result;
    }

    private static class Getters<TRow>
    {
        private static readonly ConcurrentDictionary<PropertyInfo, Func<TRow, object?>> Cache = new();

        public static Func<TRow, object?> For(PropertyInfo property) =>
            Cache.GetOrAdd(property, p =>
            {
                var row = Expression.Parameter(typeof(TRow), "r");
                return Expression.Lambda<Func<TRow, object?>>(Expression.Convert(Expression.Property(row, p), typeof(object)), row).Compile();
            });
    }
}

/// <summary>Business time-zone helpers shared by grids and the business clock.</summary>
public static class BusinessTime
{
    public static TimeZoneInfo Resolve(string? timeZoneId)
    {
        if (string.IsNullOrWhiteSpace(timeZoneId))
        {
            return TimeZoneInfo.Local;
        }

        return TimeZoneInfo.TryFindSystemTimeZoneById(timeZoneId, out var zone) ? zone : TimeZoneInfo.Local;
    }

    public static DateTime DayStartUtc(DateOnly day, TimeZoneInfo zone) =>
        TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(day.ToDateTime(TimeOnly.MinValue), DateTimeKind.Unspecified), zone);

    public static DateOnly ToBusinessDate(DateTime utc, TimeZoneInfo zone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone));
}
