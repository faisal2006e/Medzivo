namespace MediCore.Application.Common.Grid;

/// <summary>The operator set, verbatim from the ported client's FilterDropdown.</summary>
public enum FilterOperator
{
    Contains,
    NotContains,
    Like,
    NotLike,
    Equals,
    NotEquals,
    StartsWith,
    EndsWith,
    GreaterThan,
    GreaterThanOrEqual,
    LessThan,
    LessThanOrEqual,
    Between,
    Blank,
    NotBlank,
}

public static class FilterOperators
{
    private static readonly Dictionary<string, FilterOperator> ByWireName =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["contains"] = FilterOperator.Contains,
            ["notContains"] = FilterOperator.NotContains,
            ["like"] = FilterOperator.Like,
            ["notLike"] = FilterOperator.NotLike,
            ["equals"] = FilterOperator.Equals,
            ["notEquals"] = FilterOperator.NotEquals,
            ["startsWith"] = FilterOperator.StartsWith,
            ["endsWith"] = FilterOperator.EndsWith,
            ["greaterThan"] = FilterOperator.GreaterThan,
            ["greaterThanOrEqual"] = FilterOperator.GreaterThanOrEqual,
            ["lessThan"] = FilterOperator.LessThan,
            ["lessThanOrEqual"] = FilterOperator.LessThanOrEqual,
            ["between"] = FilterOperator.Between,
            ["blank"] = FilterOperator.Blank,
            ["notBlank"] = FilterOperator.NotBlank,
        };

    private static readonly Dictionary<FilterOperator, string> WireNames =
        ByWireName.ToDictionary(pair => pair.Value, pair => pair.Key);

    public static bool TryParse(string value, out FilterOperator op) => ByWireName.TryGetValue(value, out op);

    public static string WireName(this FilterOperator op) => WireNames[op];

    /// <summary>Operators that carry no value (G-12: these must never be dropped for an empty value).</summary>
    public static bool IsValueless(this FilterOperator op) => op is FilterOperator.Blank or FilterOperator.NotBlank;

    public static bool IsRelational(this FilterOperator op) =>
        op is FilterOperator.GreaterThan or FilterOperator.GreaterThanOrEqual
            or FilterOperator.LessThan or FilterOperator.LessThanOrEqual or FilterOperator.Between;

    public static bool IsText(this FilterOperator op) =>
        op is FilterOperator.Contains or FilterOperator.NotContains
            or FilterOperator.Like or FilterOperator.NotLike
            or FilterOperator.StartsWith or FilterOperator.EndsWith;

    /// <summary>Ordering a uuid, a boolean or free text with &lt; / &gt; is meaningless.</summary>
    public static bool IsOrderable(this GridColumnType type) =>
        type is GridColumnType.Number or GridColumnType.Date or GridColumnType.DateTime or GridColumnType.Time;

    /// <summary>WEB-318: a header search box on a typed column compares, it does not LIKE.</summary>
    public static FilterOperator HeaderSearchOperator(this GridColumnType type) =>
        type == GridColumnType.Text ? FilterOperator.Contains : FilterOperator.Equals;

    /// <summary>The wire spelling of a type: "string" for text and enum names (what the client has always been sent).</summary>
    public static string WireTypeName(this GridColumnType type) => type switch
    {
        GridColumnType.Text or GridColumnType.Enum => "string",
        GridColumnType.DateTime => "datetime",
        _ => type.ToString().ToLowerInvariant(),
    };

    /// <summary>The camelCase name an enum value travels as (matches the API's JSON enum converter).</summary>
    public static string EnumWireName(Enum value)
    {
        var name = value.ToString();
        return char.ToLowerInvariant(name[0]) + name[1..];
    }
}
