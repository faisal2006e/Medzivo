using System.Linq.Expressions;
using System.Reflection;
using MediCore.Application.Common.Abstractions;

namespace MediCore.Application.Common.Grid;

/// <summary>The wire type of a column; drives filter coercion and which operators apply.</summary>
public enum GridColumnType
{
    Text,
    Number,
    Boolean,
    Date,
    DateTime,
    Time,
    Uuid,

    /// <summary>
    /// A CLR enum shown as its camelCase name ("adjustmentOut", "draft"). Equality parses the name;
    /// text operators match names and become an IN over the matching values.
    /// </summary>
    Enum,
}

/// <summary>Footer aggregate the client may offer for a column. Metadata only; never computed server-side.</summary>
public enum GridAggregate
{
    None,
    Sum,
    Avg,
    Min,
    Max,
    Count,
}

public sealed record GridSort(string Column, string Direction)
{
    public const string Ascending = "asc";
    public const string Descending = "desc";

    public bool IsDescending => string.Equals(Direction, Descending, StringComparison.OrdinalIgnoreCase);
}

/// <summary>One whitelisted column. <see cref="Field"/> is the camelCase wire name and maps to a property of the row type.</summary>
public sealed record GridColumn
{
    public required string Field { get; init; }
    public required GridColumnType Type { get; init; }
    public string? DisplayName { get; init; }
    public bool Filterable { get; init; } = true;
    public bool Sortable { get; init; } = true;
    public bool Exportable { get; init; } = true;

    /// <summary>Always projected, even when the client narrows <c>columns</c> (e.g. the id, a status used for row styling).</summary>
    public bool AlwaysInclude { get; init; }

    public bool HiddenByDefault { get; init; }

    /// <summary>Callers without this permission never see the column: not in data, metadata, filters or sorts.</summary>
    public string? RequiresPermission { get; init; }

    public GridAggregate Aggregate { get; init; }

    public static GridColumn Text(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.Text, DisplayName = displayName };

    public static GridColumn Number(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.Number, DisplayName = displayName };

    public static GridColumn Boolean(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.Boolean, DisplayName = displayName };

    public static GridColumn Date(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.Date, DisplayName = displayName };

    public static GridColumn DateTime(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.DateTime, DisplayName = displayName };

    public static GridColumn Enum(string field, string? displayName = null) => new() { Field = field, Type = GridColumnType.Enum, DisplayName = displayName };
}

public enum GridParamType
{
    Text,
    Number,
    Boolean,
    Date,
    Uuid,
}

/// <summary>An extra, declared query-string parameter (e.g. <c>branchId</c>). Undeclared parameters are ignored.</summary>
public sealed record GridParam(GridParamType Type, bool Required = false);

/// <summary>Who is asking, as far as a grid cares.</summary>
public sealed record GridCaller(int? UserId, RolePermissionSet Permissions)
{
    public bool Can(string permission) => Permissions.Has(permission);
}

/// <summary>Everything a grid's source query may depend on.</summary>
public sealed record GridSourceContext(IAppDbContext Db, GridCaller Caller, IReadOnlyDictionary<string, object> Params, DateTime UtcNow)
{
    /// <summary>Today in the business's time zone (a discount's dates, a sale's business date).</summary>
    public DateOnly BusinessToday { get; init; }

    /// <summary>The business's time zone: a business-date parameter over a UTC column (an audit row's time).</summary>
    public TimeZoneInfo BusinessZone { get; init; } = TimeZoneInfo.Utc;

    /// <summary>
    /// A parameter's value, or the default when it was not sent. Asking for the wrong type throws: a
    /// number arrives as a decimal, and reading it as an int must not quietly filter on zero.
    /// </summary>
    public T? Param<T>(string name) => Params.TryGetValue(name, out var value) && value is not null ? (T)value : default;
}

/// <summary>
/// A grid: an id (stable forever — user settings are keyed on it), the permission to read it,
/// the whitelisted columns and a source query that projects straight to the row type.
/// </summary>
public abstract class GridDefinition
{
    public const int DefaultMaxPageSize = 200;
    public const int DefaultMaxExportRows = 50_000;

    public required string Id { get; init; }

    /// <summary>The caller needs any one of these to read the grid.</summary>
    public IReadOnlyList<string> ViewPermissions { get; init; } = [];

    /// <summary>Reference data every signed-in user may list (branches, payment methods…); ignores <see cref="ViewPermissions"/>.</summary>
    public bool AnyAuthenticatedUser { get; init; }

    public bool CanView(RolePermissionSet permissions) => AnyAuthenticatedUser || permissions.HasAny(ViewPermissions);

    /// <summary>Required for <c>export=true</c> (the raised row cap). Defaults to Report.Export.</summary>
    public string ExportPermission { get; init; } = Security.Permissions.Report.Export;

    public required GridSort DefaultSort { get; init; }
    public required IReadOnlyList<GridColumn> Columns { get; init; }
    public IReadOnlyList<string> SearchColumns { get; init; } = [];
    public IReadOnlyDictionary<string, GridParam> Params { get; init; } = new Dictionary<string, GridParam>();
    public int MaxPageSize { get; init; } = DefaultMaxPageSize;
    public int MaxExportRows { get; init; } = DefaultMaxExportRows;
    public bool Exportable { get; init; } = true;

    public abstract Type RowType { get; }

    internal IReadOnlyDictionary<string, GridColumn> ColumnsByField =>
        _columnsByField ??= Columns.ToDictionary(c => c.Field, StringComparer.Ordinal);

    private IReadOnlyDictionary<string, GridColumn>? _columnsByField;

    internal abstract PropertyInfo? FindProperty(string field);

    /// <summary>Double dispatch into the generic engine without reflection or <c>dynamic</c>.</summary>
    internal abstract Task<GridResult> RunAsync(GridService service, GridRequest request, GridCaller caller, TimeZoneInfo zone, CancellationToken cancellationToken);
}

public sealed class GridDefinition<TRow> : GridDefinition
    where TRow : class, new()
{
    private static readonly Dictionary<string, PropertyInfo> PropertiesByField =
        typeof(TRow).GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.CanRead && p.CanWrite)
            .ToDictionary(p => JsonName(p.Name), StringComparer.Ordinal);

    public required Func<GridSourceContext, IQueryable<TRow>> Source { get; init; }

    /// <summary>
    /// Replaces the free-text search (an OR of "contains" over <see cref="GridDefinition.SearchColumns"/>)
    /// when a grid can find its rows more cheaply — for example by looking the matching names up
    /// first and filtering the rows by their keys, instead of joining every row before the filter
    /// (docs/18 §4). Receives the trimmed, non-empty term.
    /// </summary>
    public Func<GridSourceContext, string, CancellationToken, Task<System.Linq.Expressions.Expression<Func<TRow, bool>>>>? Search { get; init; }

    public override Type RowType => typeof(TRow);

    internal override PropertyInfo? FindProperty(string field) =>
        PropertiesByField.TryGetValue(field, out var property) ? property : null;

    internal override Task<GridResult> RunAsync(GridService service, GridRequest request, GridCaller caller, TimeZoneInfo zone, CancellationToken cancellationToken) =>
        service.RunAsync(this, request, caller, zone, cancellationToken);

    private static string JsonName(string propertyName) =>
        propertyName.Length == 0 ? propertyName : char.ToLowerInvariant(propertyName[0]) + propertyName[1..];
}
