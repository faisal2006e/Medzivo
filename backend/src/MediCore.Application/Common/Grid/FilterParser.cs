using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using MediCore.Domain.Common;

namespace MediCore.Application.Common.Grid;

/// <summary>One item of the wire <c>filters</c> array. <c>value</c> may be a string, number, boolean or (for between) a two-element array.</summary>
public sealed record RawFilterItem
{
    public string? Col { get; init; }
    public string? Type { get; init; }
    public JsonElement Value { get; init; }
    public JsonElement ValueTo { get; init; }
    public string? OperatorType { get; init; }
}

/// <summary>A validated condition. <see cref="Value"/> is already coerced to the column's CLR type (text operators keep a string).</summary>
public sealed record FilterCondition(GridColumn Column, FilterOperator Operator, object? Value, object? ValueTo = null);

public sealed record FilterGroup(string Column, bool IsOr, List<FilterCondition> Conditions);

public sealed record IgnoredFilter(string Col, string Operator, string? Value, string Reason);

public sealed record ParsedFilters(IReadOnlyList<FilterGroup> Groups, IReadOnlyList<IgnoredFilter> Ignored)
{
    public static ParsedFilters Empty { get; } = new([], []);
}

/// <summary>
/// Parses and validates the wire <c>filters</c> payload against a grid definition (ported from NSS).
/// <para>
/// REJECT (400) — unknown, non-filterable or not-permitted column, or unknown operator. A column
/// name cannot be a SQL parameter, so this whitelist is the injection defence.
/// </para>
/// <para>
/// SKIP — a value that does not parse as the column's type, a relational operator on an
/// unorderable type, or an incomplete <c>between</c>. Skipped conditions are reported in
/// <c>ignoredFilters</c> so the UI can say so instead of silently showing "no results".
/// </para>
/// </summary>
public static partial class FilterParser
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    public static ParsedFilters Parse(string? raw, GridDefinition definition, IReadOnlySet<string> visibleFields) =>
        Parse(Deserialize(raw), definition, visibleFields);

    public static ParsedFilters Parse(IReadOnlyList<RawFilterItem> items, GridDefinition definition, IReadOnlySet<string> visibleFields)
    {
        var ignored = new List<IgnoredFilter>();

        // Grouped by (column, logic). A flat left-to-right fold lets one column's OR swallow every
        // other column's filter; the AND/OR selector applies WITHIN a column, columns always AND.
        // Keying on the logic too keeps a header search (always AND) out of the column's OR group.
        var grouped = new Dictionary<string, FilterGroup>(StringComparer.Ordinal);
        var order = new List<string>();

        foreach (var item in items)
        {
            var field = item.Col?.Trim();
            if (string.IsNullOrEmpty(field))
            {
                continue;
            }

            // An invisible (permission-restricted) column gets the same error as an unknown one,
            // so the response never confirms that it exists.
            if (!visibleFields.Contains(field) || !definition.ColumnsByField.TryGetValue(field, out var column))
            {
                throw UnknownColumn(definition, field);
            }

            if (!column.Filterable)
            {
                throw new ValidationFailedException(ErrorCodes.GridColumnNotAllowed, $"Column '{field}' is not filterable.", meta: Meta(definition, field));
            }

            var rawOperator = string.IsNullOrWhiteSpace(item.Type) ? "contains" : item.Type.Trim();
            if (!FilterOperators.TryParse(rawOperator, out var op))
            {
                var meta = Meta(definition, field);
                meta["operator"] = rawOperator;
                throw new ValidationFailedException(ErrorCodes.GridOperatorNotAllowed, $"Unknown filter operator '{rawOperator}'.", meta: meta);
            }

            var (value, valueTo) = ReadValues(item);
            var (condition, reason) = column.Type == GridColumnType.Enum
                ? ResolveEnum(column, op, value, definition.FindProperty(field)!.PropertyType)
                : Resolve(column, op, value, valueTo);
            if (reason is not null)
            {
                ignored.Add(new IgnoredFilter(field, op.WireName(), value, reason));
                continue;
            }

            var isOr = string.Equals(item.OperatorType, "or", StringComparison.OrdinalIgnoreCase);
            var key = isOr ? field + " or" : field + " and";
            if (grouped.TryGetValue(key, out var group))
            {
                group.Conditions.Add(condition!);
            }
            else
            {
                grouped[key] = new FilterGroup(field, isOr, [condition!]);
                order.Add(key);
            }
        }

        return new ParsedFilters([.. order.Select(key => grouped[key])], ignored);
    }

    /// <summary>Returns null when the value cannot be read as the column's type.</summary>
    public static object? Coerce(string value, GridColumnType type)
    {
        var trimmed = value.Trim();
        switch (type)
        {
            case GridColumnType.Number:
                return decimal.TryParse(trimmed, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) ? number : null;

            case GridColumnType.Boolean:
                if (IsAnyOf(trimmed, "true", "1", "yes"))
                {
                    return true;
                }

                return IsAnyOf(trimmed, "false", "0", "no") ? false : null;

            case GridColumnType.Date:
                return DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) ? date : null;

            case GridColumnType.DateTime:
                // A plain date against a timestamp stays a DateOnly and is compared as a whole
                // (business) day — otherwise "on 7 September" matches only rows stored at midnight.
                if (DateOnlyPattern().IsMatch(trimmed))
                {
                    return DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day) ? day : null;
                }

                return DateTime.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var instant)
                    ? instant
                    : null;

            case GridColumnType.Time:
                return TimePattern().IsMatch(trimmed) && TimeOnly.TryParse(trimmed, CultureInfo.InvariantCulture, out var time) ? time : null;

            case GridColumnType.Uuid:
                return Guid.TryParseExact(trimmed, "D", out var uuid) ? uuid : null;

            case GridColumnType.Text:
            default:
                return trimmed;
        }
    }

    private static (FilterCondition? Condition, string? Reason) Resolve(GridColumn column, FilterOperator op, string? rawValue, string? rawValueTo)
    {
        if (op.IsValueless())
        {
            return (new FilterCondition(column, op, null), null);
        }

        if (string.IsNullOrWhiteSpace(rawValue))
        {
            return (null, "empty_value");
        }

        if (op.IsRelational() && !column.Type.IsOrderable())
        {
            return (null, $"operator_{op.WireName()}_not_valid_for_{TypeName(column.Type)}");
        }

        // A text operator on a number or uuid is legitimate ("contains 30" on a code number): the
        // column is compared as text and the value stays a string. Dates and booleans are not
        // text-searchable — their text form depends on the server's culture.
        if (op.IsText())
        {
            return column.Type is GridColumnType.Text or GridColumnType.Number or GridColumnType.Uuid
                ? (new FilterCondition(column, op, rawValue.Trim()), null)
                : (null, $"operator_{op.WireName()}_not_valid_for_{TypeName(column.Type)}");
        }

        if (op == FilterOperator.Between)
        {
            if (string.IsNullOrWhiteSpace(rawValueTo))
            {
                return (null, "between_requires_two_values");
            }

            var from = Coerce(rawValue, column.Type);
            var to = Coerce(rawValueTo, column.Type);
            return from is null || to is null
                ? (null, $"value_not_a_{TypeName(column.Type)}")
                : (new FilterCondition(column, op, from, to), null);
        }

        var coerced = Coerce(rawValue, column.Type);
        return coerced is null
            ? (null, $"value_not_a_{TypeName(column.Type)}")
            : (new FilterCondition(column, op, coerced), null);
    }

    /// <summary>
    /// Enum columns: equality parses the name (case-insensitive, camel or Pascal case); text
    /// operators keep the text and are matched against the names by the query builder.
    /// </summary>
    private static (FilterCondition? Condition, string? Reason) ResolveEnum(GridColumn column, FilterOperator op, string? rawValue, Type propertyType)
    {
        if (op.IsValueless())
        {
            return (new FilterCondition(column, op, null), null);
        }

        if (string.IsNullOrWhiteSpace(rawValue))
        {
            return (null, "empty_value");
        }

        if (op.IsText())
        {
            return (new FilterCondition(column, op, rawValue.Trim()), null);
        }

        if (op is FilterOperator.Equals or FilterOperator.NotEquals)
        {
            var enumType = Nullable.GetUnderlyingType(propertyType) ?? propertyType;
            return TryParseEnum(enumType, rawValue, out var value)
                ? (new FilterCondition(column, op, value), null)
                : (null, "value_not_an_option");
        }

        return (null, $"operator_{op.WireName()}_not_valid_for_enum");
    }

    /// <summary>Parses an enum by name only — a number would bypass the whitelist of names.</summary>
    internal static bool TryParseEnum(Type enumType, string text, out object? value)
    {
        var trimmed = text.Trim();
        if (trimmed.Length > 0 && !char.IsDigit(trimmed[0]) && trimmed[0] != '-'
            && Enum.TryParse(enumType, trimmed, ignoreCase: true, out value) && Enum.IsDefined(enumType, value!))
        {
            return true;
        }

        value = null;
        return false;
    }

    /// <summary>
    /// Reads <c>value</c> as text whatever JSON type the client used (NSS refused unquoted numbers).
    /// For between, the second value comes from <c>valueTo</c>, a two-element array, or "from,to".
    /// </summary>
    private static (string? Value, string? ValueTo) ReadValues(RawFilterItem item)
    {
        if (item.Value.ValueKind == JsonValueKind.Array)
        {
            var parts = item.Value.EnumerateArray().Select(Scalar).ToList();
            return (parts.ElementAtOrDefault(0), parts.ElementAtOrDefault(1));
        }

        var value = Scalar(item.Value);
        var valueTo = Scalar(item.ValueTo);
        if (valueTo is null && item.Type is not null
            && string.Equals(item.Type.Trim(), "between", StringComparison.OrdinalIgnoreCase)
            && value is not null && value.Contains(',', StringComparison.Ordinal))
        {
            var split = value.Split(',', 2);
            return (split[0], split[1]);
        }

        return (value, valueTo);
    }

    private static string? Scalar(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.String => element.GetString(),
        JsonValueKind.Number => element.GetRawText(),
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        _ => null,
    };

    private static List<RawFilterItem> Deserialize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<List<RawFilterItem>>(raw, JsonOptions) ?? [];
        }
        catch (JsonException)
        {
            throw ValidationFailedException.ForField("filters", "`filters` must be a JSON array of {col, type, value, operatorType}.");
        }
    }

    private static bool IsAnyOf(string value, params string[] candidates) =>
        candidates.Any(candidate => string.Equals(value, candidate, StringComparison.OrdinalIgnoreCase));

    internal static Dictionary<string, object?> Meta(GridDefinition definition, string column) =>
        new(StringComparer.Ordinal) { ["gridId"] = definition.Id, ["column"] = column };

    internal static ValidationFailedException UnknownColumn(GridDefinition definition, string field) =>
        new(ErrorCodes.GridColumnNotAllowed, $"Unknown column '{field}' on grid '{definition.Id}'.", meta: Meta(definition, field));

    private static string TypeName(GridColumnType type) => type == GridColumnType.DateTime ? "datetime" : type.ToString().ToLowerInvariant();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")]
    private static partial Regex DateOnlyPattern();

    [GeneratedRegex(@"^\d{2}:\d{2}(:\d{2})?$")]
    private static partial Regex TimePattern();
}
