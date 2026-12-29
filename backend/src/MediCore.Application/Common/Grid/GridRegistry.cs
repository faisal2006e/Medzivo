using System.Text.RegularExpressions;
using MediCore.Domain.Common;

namespace MediCore.Application.Common.Grid;

/// <summary>
/// Every grid in the system, validated once at startup so a broken definition stops the app
/// booting instead of failing on a user's first request.
/// </summary>
public sealed partial class GridRegistry
{
    private readonly Dictionary<string, GridDefinition> _grids = new(StringComparer.Ordinal);

    public GridRegistry(IEnumerable<GridDefinition> definitions)
    {
        foreach (var definition in definitions)
        {
            Register(definition);
        }
    }

    public IReadOnlyCollection<GridDefinition> All => _grids.Values;

    public bool Has(string id) => _grids.ContainsKey(id);

    /// <summary>An unknown grid is a client error (400), not a crash.</summary>
    public GridDefinition Get(string id) =>
        _grids.TryGetValue(id, out var definition)
            ? definition
            : throw new ValidationFailedException(ErrorCodes.GridNotFound, $"Unknown grid '{id}'.", meta: new Dictionary<string, object?> { ["gridId"] = id });

    public void Register(GridDefinition definition)
    {
        Validate(definition);
        if (!_grids.TryAdd(definition.Id, definition))
        {
            throw new InvalidOperationException($"Grid '{definition.Id}' is registered twice.");
        }
    }

    private static void Validate(GridDefinition definition)
    {
        var id = definition.Id;
        if (!GridIdPattern().IsMatch(id))
        {
            throw new InvalidOperationException($"Grid id '{id}' must be kebab-case (it keys persisted user settings).");
        }

        if (definition.Columns.Count == 0)
        {
            throw new InvalidOperationException($"Grid '{id}' has no columns.");
        }

        if (definition.ViewPermissions.Count == 0 && !definition.AnyAuthenticatedUser)
        {
            throw new InvalidOperationException($"Grid '{id}' declares no view permission (set AnyAuthenticatedUser for reference data).");
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var column in definition.Columns)
        {
            if (!FieldPattern().IsMatch(column.Field))
            {
                throw new InvalidOperationException($"Grid '{id}': column '{column.Field}' is not a valid camelCase identifier.");
            }

            if (!seen.Add(column.Field))
            {
                throw new InvalidOperationException($"Grid '{id}': column '{column.Field}' is declared twice.");
            }

            var property = definition.FindProperty(column.Field)
                ?? throw new InvalidOperationException($"Grid '{id}': column '{column.Field}' has no matching read/write property on {definition.RowType.Name}.");

            if (!IsCompatible(column.Type, property.PropertyType))
            {
                throw new InvalidOperationException($"Grid '{id}': column '{column.Field}' is {column.Type} but {definition.RowType.Name}.{property.Name} is {property.PropertyType.Name}.");
            }
        }

        if (!seen.Contains("id"))
        {
            throw new InvalidOperationException($"Grid '{id}' has no 'id' column (rows need an identity and a stable sort tiebreaker).");
        }

        if (!definition.ColumnsByField.TryGetValue(definition.DefaultSort.Column, out var sortColumn) || !sortColumn.Sortable)
        {
            throw new InvalidOperationException($"Grid '{id}': default sort column '{definition.DefaultSort.Column}' does not exist or is not sortable.");
        }

        if (definition.DefaultSort.Direction is not (GridSort.Ascending or GridSort.Descending))
        {
            throw new InvalidOperationException($"Grid '{id}': default sort direction must be 'asc' or 'desc'.");
        }

        foreach (var search in definition.SearchColumns)
        {
            if (!definition.ColumnsByField.TryGetValue(search, out var column) || column.Type != GridColumnType.Text)
            {
                throw new InvalidOperationException($"Grid '{id}': search column '{search}' does not exist or is not a text column.");
            }
        }

        foreach (var (name, param) in definition.Params)
        {
            if (!FieldPattern().IsMatch(name))
            {
                throw new InvalidOperationException($"Grid '{id}': parameter '{name}' is not a valid identifier.");
            }

            if (definition.ColumnsByField.TryGetValue(name, out var column) && !IsCompatible(param.Type, column.Type))
            {
                throw new InvalidOperationException($"Grid '{id}': parameter '{name}' does not match the type of the column it filters.");
            }
        }
    }

    private static bool IsCompatible(GridColumnType type, Type clr)
    {
        var t = Nullable.GetUnderlyingType(clr) ?? clr;
        return type switch
        {
            GridColumnType.Text => t == typeof(string),
            GridColumnType.Number => t == typeof(int) || t == typeof(long) || t == typeof(short) || t == typeof(byte) || t == typeof(decimal) || t == typeof(double),
            GridColumnType.Boolean => t == typeof(bool),
            GridColumnType.Date => t == typeof(DateOnly),
            GridColumnType.DateTime => t == typeof(DateTime),
            GridColumnType.Time => t == typeof(TimeOnly),
            GridColumnType.Uuid => t == typeof(Guid),
            GridColumnType.Enum => t.IsEnum,
            _ => false,
        };
    }

    private static bool IsCompatible(GridParamType param, GridColumnType column) => (param, column) switch
    {
        (GridParamType.Text, GridColumnType.Text) => true,
        (GridParamType.Text, GridColumnType.Enum) => true,
        (GridParamType.Number, GridColumnType.Number) => true,
        (GridParamType.Boolean, GridColumnType.Boolean) => true,
        (GridParamType.Date, GridColumnType.Date) => true,
        (GridParamType.Uuid, GridColumnType.Uuid) => true,
        _ => false,
    };

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex GridIdPattern();

    [GeneratedRegex("^[a-z][A-Za-z0-9]*$")]
    private static partial Regex FieldPattern();
}
