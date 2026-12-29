using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Reports;
using MediCore.Domain.Common;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>
/// Whether a blueprint is one its source can answer (docs/32 §2) — checked when it is saved, and
/// again before every run.
///
/// <para>
/// Checking it twice is the point. A blueprint is stored as JSON, and the fields a source offers
/// change when the clinic's own code does; a report saved last month must not be able to run as
/// something its source no longer declares. Nothing is ever repaired quietly — a blueprint that no
/// longer makes sense says so, naming the part that is wrong, so that whoever built it can fix it.
/// </para>
/// </summary>
public static class ReportBlueprintCheck
{
    public const int MaxColumns = 24;
    public const int MaxKeys = 4;
    public const int MaxFilters = 20;
    public const int MaxLimit = 10_000;

    public static void Check(ReportSourceDescriptor source, ReportBlueprint blueprint)
    {
        if (!string.Equals(blueprint.Source, source.Id, StringComparison.Ordinal))
        {
            throw Problem("source", $"This report reads “{blueprint.Source}”, which is not “{source.Id}”.");
        }

        var fields = source.Fields.ToDictionary(field => field.Key, StringComparer.Ordinal);
        Columns(blueprint, fields);
        Filters(blueprint, fields);
        Sort(blueprint);
        Chart(blueprint);

        if (blueprint.Limit is { } limit && (limit < 1 || limit > MaxLimit))
        {
            throw Problem("limit", $"A report shows between 1 and {MaxLimit:N0} rows.");
        }
    }

    private static void Columns(ReportBlueprint blueprint, IReadOnlyDictionary<string, ReportField> fields)
    {
        if (blueprint.Columns.Count == 0)
        {
            throw Problem("columns", "A report needs at least one column.");
        }

        if (blueprint.Columns.Count > MaxColumns)
        {
            throw Problem("columns", $"A report has at most {MaxColumns} columns.");
        }

        var keys = new HashSet<string>(StringComparer.Ordinal);
        var slots = new Dictionary<ReportBuffer.Slot, int>();
        var grouped = blueprint.IsGrouped;
        var groupCount = 0;

        for (var index = 0; index < blueprint.Columns.Count; index++)
        {
            var column = blueprint.Columns[index];
            var at = $"columns[{index}]";

            if (string.IsNullOrWhiteSpace(column.Key) || !keys.Add(column.Key))
            {
                throw Problem($"{at}.key", "Every column needs a name of its own.");
            }

            if ((column.Field is null) == (column.Formula is null))
            {
                throw Problem($"{at}.field", "A column is either one of the source's fields or a worked-out one, not both and not neither.");
            }

            ReportField? field = null;
            if (column.Field is { } key)
            {
                if (!fields.TryGetValue(key, out field))
                {
                    throw Problem($"{at}.field", $"“{key}” is not a field of this report's source.");
                }
            }
            else
            {
                foreach (var name in ReportFormula.FieldsUsed(column.Formula!))
                {
                    if (!fields.TryGetValue(name, out var other))
                    {
                        throw Problem($"{at}.formula", $"“{name}” is not a field of this report's source.");
                    }

                    if (!other.IsNumber)
                    {
                        throw Problem($"{at}.formula", $"“{other.Label}” is not a number, so it cannot be worked out with.");
                    }
                }
            }

            if (column.Group)
            {
                groupCount++;
                if (field is null)
                {
                    throw Problem($"{at}.group", "A worked-out column is not something to group by.");
                }

                if (!field.Groupable)
                {
                    throw Problem($"{at}.group", $"“{field.Label}” is not something to group by.");
                }

                if (column.Grain is { } grain)
                {
                    if (!ReportGrains.All.Contains(grain))
                    {
                        throw Problem($"{at}.grain", $"“{grain}” is not a day, a month or a year.");
                    }

                    if (field.Type != ReportColumnTypes.Date)
                    {
                        throw Problem($"{at}.grain", $"“{field.Label}” is not a date, so it has no day, month or year.");
                    }
                }

                if (column.Aggregate is not null)
                {
                    throw Problem($"{at}.aggregate", "A column the rows are grouped by is not also worked out across them.");
                }
            }
            else if (column.Aggregate is { } aggregate)
            {
                if (!ReportAggregates.All.Contains(aggregate))
                {
                    throw Problem($"{at}.aggregate", $"“{aggregate}” is not something that can be worked out across rows.");
                }

                if (!grouped)
                {
                    throw Problem($"{at}.aggregate", "Nothing is grouped, so there is nothing for this column to be worked out across.");
                }

                if (ReportAggregates.NeedsNumber(aggregate) && field is { IsNumber: false })
                {
                    throw Problem($"{at}.aggregate", $"“{field.Label}” is not a number, so it cannot be added up or averaged.");
                }
            }
            else if (grouped)
            {
                throw Problem(
                    $"{at}.aggregate",
                    $"The rows are grouped, so “{column.Label ?? column.Key}” has to say how it is worked out across them.");
            }

            if (column.Total && !IsNumeric(column, field))
            {
                throw Problem($"{at}.total", "Only a number has a total.");
            }

            var slot = SlotOf(column, field);
            var used = slots.TryGetValue(slot, out var taken) ? taken : 0;
            slots[slot] = used + 1;
            if (used + 1 > ReportBuffer.CountOf(slot))
            {
                throw Problem($"{at}.field", $"A report holds at most {ReportBuffer.CountOf(slot)} columns of that kind.");
            }
        }

        if (groupCount > MaxKeys)
        {
            throw Problem("columns", $"A report groups by at most {MaxKeys} columns.");
        }
    }

    private static void Filters(ReportBlueprint blueprint, IReadOnlyDictionary<string, ReportField> fields)
    {
        if (blueprint.Filters.Count > MaxFilters)
        {
            throw Problem("filters", $"A report has at most {MaxFilters} conditions.");
        }

        for (var index = 0; index < blueprint.Filters.Count; index++)
        {
            var filter = blueprint.Filters[index];
            if (!fields.ContainsKey(filter.Field))
            {
                throw Problem($"filters[{index}].field", $"“{filter.Field}” is not a field of this report's source.");
            }

            if (!FilterOperators.TryParse(filter.Operator, out _))
            {
                throw Problem($"filters[{index}].operator", $"“{filter.Operator}” is not a condition.");
            }
        }
    }

    private static void Sort(ReportBlueprint blueprint)
    {
        var keys = blueprint.Columns.Select(column => column.Key).ToHashSet(StringComparer.Ordinal);
        for (var index = 0; index < blueprint.Sort.Count; index++)
        {
            if (!keys.Contains(blueprint.Sort[index].Key))
            {
                throw Problem($"sort[{index}].key", $"“{blueprint.Sort[index].Key}” is not a column of this report.");
            }
        }
    }

    private static void Chart(ReportBlueprint blueprint)
    {
        if (blueprint.Chart is not { } chart)
        {
            return;
        }

        if (chart.Kind is not (BlueprintChart.Columns or BlueprintChart.Bars))
        {
            throw Problem("chart.kind", $"“{chart.Kind}” is not a kind of chart this draws.");
        }

        var keys = blueprint.Columns.Select(column => column.Key).ToHashSet(StringComparer.Ordinal);
        if (!keys.Contains(chart.Label))
        {
            throw Problem("chart.label", "The chart is labelled by a column the report does not have.");
        }

        if (chart.Values.Count == 0)
        {
            throw Problem("chart.values", "A chart measures at least one column.");
        }

        if (chart.Kind == BlueprintChart.Bars && chart.Values.Count > 1)
        {
            throw Problem("chart.values", "Ranked bars measure one column.");
        }

        if (chart.Kind == BlueprintChart.Columns && chart.Values.Count > 2)
        {
            throw Problem("chart.values", "Columns measure at most two.");
        }

        foreach (var value in chart.Values.Where(value => !keys.Contains(value)))
        {
            throw Problem("chart.values", $"The chart measures “{value}”, which the report does not have.");
        }
    }

    private static bool IsNumeric(BlueprintColumn column, ReportField? field) =>
        column.Formula is not null
        || (column.Aggregate is { } aggregate && (ReportAggregates.IsCount(aggregate) || ReportAggregates.NeedsNumber(aggregate)))
        || field is { IsNumber: true };

    /// <summary>The same choice the compiler makes, so a report that is checked will also run.</summary>
    private static ReportBuffer.Slot SlotOf(BlueprintColumn column, ReportField? field)
    {
        if (column.Aggregate is { } aggregate)
        {
            if (ReportAggregates.IsCount(aggregate))
            {
                return ReportBuffer.Slot.Count;
            }

            if (ReportAggregates.NeedsNumber(aggregate))
            {
                return ReportBuffer.Slot.Number;
            }
        }

        if (column.Formula is not null)
        {
            return ReportBuffer.Slot.Number;
        }

        if (column.Group && column.Grain is ReportGrains.Month or ReportGrains.Year)
        {
            return ReportBuffer.Slot.Count;
        }

        return field!.Filtering switch
        {
            GridColumnType.Number => ReportBuffer.Slot.Number,
            GridColumnType.Date => ReportBuffer.Slot.Date,
            GridColumnType.DateTime => ReportBuffer.Slot.Time,
            GridColumnType.Boolean => ReportBuffer.Slot.Flag,
            GridColumnType.Enum => ReportBuffer.Slot.Count,
            _ => ReportBuffer.Slot.Text,
        };
    }

    private static ValidationFailedException Problem(string field, string message) =>
        ValidationFailedException.ForField(field, message);
}
