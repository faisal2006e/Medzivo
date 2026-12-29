using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Reports;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>
/// What a clinic may build a report out of (docs/32 §1).
///
/// <para>
/// A <b>source</b> is one table of rows the clinic already has a right to read — its sales, its sale
/// lines, its stock, its purchases — declared once, in code, with every field it offers. A
/// <b>blueprint</b> is what somebody did with one: the columns they kept, the filters they set, how
/// they grouped it and what they totalled. Nothing in a blueprint is a name the server has not
/// already declared here, which is what makes "build your own report" safe to offer: there is no
/// place in it where a table, a column or a condition can be written freehand.
/// </para>
/// </summary>
public sealed record ReportField
{
    public required string Key { get; init; }

    public required string Label { get; init; }

    /// <summary>How it is drawn and exported: <see cref="ReportColumnTypes"/>.</summary>
    public required string Type { get; init; }

    /// <summary>How it is filtered, which the grid engine's operators and coercion already decide.</summary>
    public required GridColumnType Filtering { get; init; }

    /// <summary>Whether rows may be grouped by it. A money column is not something to group by.</summary>
    public bool Groupable { get; init; } = true;

    /// <summary>Whether it adds up: a quantity or an amount does, a price does not (an average does).</summary>
    public bool Summable { get; init; }

    /// <summary>Without this permission the field is not offered, not shown, and not filterable.</summary>
    public string? Requires { get; init; }

    /// <summary>A closed set of values, for the viewer's badges: <see cref="ReportVocabularies"/>.</summary>
    public string? Vocabulary { get; init; }

    /// <summary>The lookup the filter's value picker uses (<c>product</c>, <c>customer</c>, …), where it has one.</summary>
    public string? Lookup { get; init; }

    public bool IsNumber => Type is ReportColumnTypes.Money or ReportColumnTypes.Number
        or ReportColumnTypes.Quantity or ReportColumnTypes.Percent;
}

/// <summary>A source as the builder screen lists it.</summary>
public sealed record ReportSourceDescriptor
{
    public required string Id { get; init; }

    public required string Name { get; init; }

    public required string Description { get; init; }

    /// <summary><see cref="ReportCategories"/>: which shelf a report built on it goes on.</summary>
    public required string Category { get; init; }

    /// <summary>Every one of these is needed to build on it, and to run anything built on it.</summary>
    public required IReadOnlyList<string> Permissions { get; init; }

    /// <summary>What the Run dialog asks before a report over this source can run.</summary>
    public required IReadOnlyList<ReportParameter> Parameters { get; init; }

    public required IReadOnlyList<ReportField> Fields { get; init; }
}

/// <summary>What one column of a built report is made of.</summary>
public sealed record BlueprintColumn
{
    /// <summary>Its key in the answer, and what a sort or a chart names it by.</summary>
    public required string Key { get; init; }

    /// <summary>A field of the source — or <see cref="Formula"/>, never both.</summary>
    public string? Field { get; init; }

    /// <summary>Arithmetic over the source's number fields: <c>quantity * unitPrice</c>.</summary>
    public string? Formula { get; init; }

    public string? Label { get; init; }

    /// <summary><see cref="ReportColumnTypes"/>; the field's own type when it is left out.</summary>
    public string? Type { get; init; }

    /// <summary>This column is a group key: the rows are collapsed to one per distinct value of it.</summary>
    public bool Group { get; init; }

    /// <summary>For a date group key: <c>day</c>, <c>month</c> or <c>year</c>. A day when left out.</summary>
    public string? Grain { get; init; }

    /// <summary>
    /// How the column is worked out for a group: <c>sum</c>, <c>avg</c>, <c>min</c>, <c>max</c>,
    /// <c>count</c> or <c>countDistinct</c>. Required of every column that is not a group key once
    /// anything is grouped — there is no honest answer for "the product name of 400 rows".
    /// </summary>
    public string? Aggregate { get; init; }

    /// <summary>Totalled in the footer, over the whole result rather than the rows shown.</summary>
    public bool Total { get; init; }

    /// <summary>Also shown as a headline figure across the top.</summary>
    public bool Figure { get; init; }
}

/// <summary>One condition, in the grid engine's own operator set.</summary>
public sealed record BlueprintFilter
{
    public required string Field { get; init; }

    /// <summary><see cref="FilterOperators"/>: <c>equals</c>, <c>contains</c>, <c>greaterThan</c>, …</summary>
    public required string Operator { get; init; }

    public string? Value { get; init; }

    /// <summary>The second value of <c>between</c>.</summary>
    public string? ValueTo { get; init; }
}

public sealed record BlueprintSort
{
    public required string Key { get; init; }

    public bool Descending { get; init; }
}

/// <summary>
/// The picture over the table. Two kinds, because the clinic's own dashboard draws two and a report
/// that invents a third would need a charting library to draw it.
/// </summary>
public sealed record BlueprintChart
{
    public const string Columns = "columns";
    public const string Bars = "bars";

    /// <summary><see cref="Columns"/> (over time, up to two values) or <see cref="Bars"/> (ranked, one value).</summary>
    public required string Kind { get; init; }

    /// <summary>The column whose values label the columns or the bars.</summary>
    public required string Label { get; init; }

    /// <summary>The column or columns measured.</summary>
    public required IReadOnlyList<string> Values { get; init; }
}

/// <summary>A whole built report: where its rows come from and everything done to them.</summary>
public sealed record ReportBlueprint
{
    public required string Source { get; init; }

    public IReadOnlyList<BlueprintColumn> Columns { get; init; } = [];

    public IReadOnlyList<BlueprintFilter> Filters { get; init; } = [];

    public IReadOnlyList<BlueprintSort> Sort { get; init; } = [];

    /// <summary>Rows beyond this are cut, under whatever the run already allows. A top-20 list.</summary>
    public int? Limit { get; init; }

    public BlueprintChart? Chart { get; init; }

    /// <summary>Whether anything is grouped, which decides what every other column has to be.</summary>
    public bool IsGrouped => Columns.Any(column => column.Group);
}

/// <summary>The aggregate names a blueprint may use.</summary>
public static class ReportAggregates
{
    public const string Sum = "sum";
    public const string Average = "avg";
    public const string Min = "min";
    public const string Max = "max";
    public const string Count = "count";
    public const string CountDistinct = "countDistinct";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Sum, Average, Min, Max, Count, CountDistinct,
    };

    /// <summary>Counting answers a number whatever it counts; the rest answer in the column's own type.</summary>
    public static bool IsCount(string aggregate) => aggregate is Count or CountDistinct;

    /// <summary>These need a number to work on; counting does not.</summary>
    public static bool NeedsNumber(string aggregate) => aggregate is Sum or Average;
}

/// <summary>How a date group key is cut.</summary>
public static class ReportGrains
{
    public const string Day = "day";
    public const string Month = "month";
    public const string Year = "year";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal) { Day, Month, Year };
}
