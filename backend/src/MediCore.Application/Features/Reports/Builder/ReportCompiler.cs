using System.Linq.Expressions;
using System.Reflection;
using System.Text.Json;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Reports;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>
/// Turns a blueprint into a query (docs/32 §2).
///
/// <para>
/// Everything a person chose is a name this server declared: a field is a property of the source's
/// row type, an operator is the grid engine's own, a formula is arithmetic over those same fields.
/// What comes out is an expression tree, which EF Core translates to parameterised SQL — so a report
/// somebody built runs exactly as a report somebody wrote in C# does, and at no point is anything
/// typed into the designer sent to the database as text.
/// </para>
///
/// <para>
/// Three queries at most: the rows; the totals, which are worked out over the whole result and
/// never over the page; and a count, only when there turned out to be more rows than were read.
/// </para>
/// </summary>
internal static class ReportCompiler
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private static readonly IReadOnlyDictionary<string, object?> NoTotals = new Dictionary<string, object?>();

    public static async Task<ReportData> RunAsync<TRow>(
        IQueryable<TRow> rows,
        GridDefinition<TRow> grid,
        ReportSourceDescriptor descriptor,
        ReportBlueprint blueprint,
        ReportRun run,
        CancellationToken cancellationToken)
        where TRow : class, new()
    {
        var visible = descriptor.Fields
            .Where(field => field.Requires is null || run.Can(field.Requires))
            .ToDictionary(field => field.Key, StringComparer.Ordinal);

        var filtered = ApplyFilters(rows, grid, blueprint, visible.Keys.ToHashSet(StringComparer.Ordinal), run);
        var plan = Build(blueprint, visible, grid);
        if (plan.Columns.Count == 0)
        {
            return new ReportData { Columns = [], Rows = [], Note = "Nothing in this report is yours to see." };
        }

        var keys = plan.Columns.Where(column => column.IsKey).ToList();
        var limit = Math.Min(blueprint.Limit ?? run.MaxRows, run.MaxRows);

        var shaped = plan.Grouped
            ? Shape(filtered, plan, keys, plan.Columns, column => column.Aggregate ?? ReportAggregates.Sum)
            : filtered.Select(Project<TRow>(plan.Columns, plan.Row));

        var buffers = await Sort(shaped, plan.Columns, blueprint).Take(limit + 1).ToListAsync(cancellationToken);

        int? total = null;
        if (buffers.Count > limit)
        {
            buffers.RemoveAt(buffers.Count - 1);
            total = plan.Grouped
                ? await Shape(filtered, plan, keys, plan.Columns, column => column.Aggregate ?? ReportAggregates.Sum).CountAsync(cancellationToken)
                : await filtered.CountAsync(cancellationToken);
        }

        var totals = await TotalsAsync(filtered, plan, cancellationToken);

        return new ReportData
        {
            Columns = [.. plan.Columns.Select(column => column.Reported)],
            Rows = [.. buffers.Select(buffer => Read(buffer, plan.Columns))],
            TotalRows = total,
            Totals = totals,
            Summary = Figures(plan.Columns, totals),
            Chart = Chart(plan.Columns, blueprint),
        };
    }

    /* ── Filters ─────────────────────────────────────────────────────────── */

    /// <summary>
    /// The blueprint's conditions through the grid engine's own parser and builder — the same
    /// operators, the same coercion of a typed value, and the same refusal of a column the caller
    /// may not see. A report's filters are a grid's filters; there is no second set of rules.
    /// </summary>
    private static IQueryable<TRow> ApplyFilters<TRow>(
        IQueryable<TRow> rows,
        GridDefinition<TRow> grid,
        ReportBlueprint blueprint,
        IReadOnlySet<string> visible,
        ReportRun run)
        where TRow : class, new()
    {
        if (blueprint.Filters.Count == 0)
        {
            return rows;
        }

        var raw = JsonSerializer.Serialize(
            blueprint.Filters.Select(filter => new
            {
                col = filter.Field,
                operatorType = filter.Operator,
                value = filter.Value,
                valueTo = filter.ValueTo,
            }),
            Json);

        var parsed = FilterParser.Parse(raw, grid, visible);
        return GridQueryBuilder.ApplyFilters(rows, grid, parsed.Groups, day => BusinessTime.DayStartUtc(day, run.Zone));
    }

    /* ── The plan ────────────────────────────────────────────────────────── */

    /// <summary>One output column: where its value comes from, and which slot it lands in.</summary>
    private sealed record PlannedColumn
    {
        public required BlueprintColumn Source { get; init; }

        public required ReportColumn Reported { get; init; }

        /// <summary>Over the source row, before any grouping.</summary>
        public required LambdaExpression Value { get; init; }

        public required PropertyInfo Property { get; init; }

        /// <summary>Set when the value came from an enum, so its name goes back on the way out.</summary>
        public Type? EnumType { get; init; }

        /// <summary>A month key travels as 202610 and is written back as "2026-10".</summary>
        public bool IsMonthKey { get; init; }

        public bool IsKey => Source.Group;

        public string? Aggregate => Source.Aggregate;

        public bool IsTotalled => Source.Total || Source.Figure;
    }

    private sealed record QueryPlan<TRow>
    {
        public required IReadOnlyList<PlannedColumn> Columns { get; init; }

        public required ParameterExpression Row { get; init; }

        public bool Grouped => Columns.Any(column => column.IsKey);
    }

    private static QueryPlan<TRow> Build<TRow>(
        ReportBlueprint blueprint,
        IReadOnlyDictionary<string, ReportField> visible,
        GridDefinition<TRow> grid)
        where TRow : class, new()
    {
        var row = Expression.Parameter(typeof(TRow), "r");
        var properties = visible.Keys
            .Select(key => (Key: key, Property: grid.FindProperty(key)))
            .Where(pair => pair.Property is not null)
            .ToDictionary(pair => pair.Key, pair => pair.Property!, StringComparer.Ordinal);

        var used = new Dictionary<ReportBuffer.Slot, int>();
        var planned = new List<PlannedColumn>();
        foreach (var column in blueprint.Columns.Where(column => CanSee(column, visible)))
        {
            var (value, enumType, isMonthKey) = Value(column, row, properties);
            var slot = SlotFor(value.Type, column);
            var index = used.TryGetValue(slot, out var taken) ? taken : 0;
            used[slot] = index + 1;

            planned.Add(new PlannedColumn
            {
                Source = column,
                Reported = Reported(column, visible),
                Value = Expression.Lambda(value, row),
                Property = ReportBuffer.Property(slot, index),
                EnumType = enumType,
                IsMonthKey = isMonthKey,
            });
        }

        return new QueryPlan<TRow> { Columns = planned, Row = row };
    }

    /// <summary>A column over something this caller may not see is left out, not refused.</summary>
    private static bool CanSee(BlueprintColumn column, IReadOnlyDictionary<string, ReportField> visible) =>
        column.Field is { } field
            ? visible.ContainsKey(field)
            : column.Formula is { } formula && ReportFormula.FieldsUsed(formula).All(visible.ContainsKey);

    private static (Expression Value, Type? EnumType, bool IsMonthKey) Value(
        BlueprintColumn column,
        ParameterExpression row,
        IReadOnlyDictionary<string, PropertyInfo> properties)
    {
        if (column.Formula is { } formula)
        {
            return (ReportFormula.Build(formula, row, properties), null, false);
        }

        var property = properties[column.Field!];
        var member = Expression.Property(row, property);
        var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;

        // A date grouped by month or year travels as a number (202610, 2026), so that it groups and
        // sorts in the database; the viewer is told what it means and writes it back out.
        if (column.Group && type == typeof(DateOnly) && column.Grain is ReportGrains.Month or ReportGrains.Year)
        {
            var year = Expression.Property(member, nameof(DateOnly.Year));
            var month = Expression.Property(member, nameof(DateOnly.Month));
            Expression key = column.Grain == ReportGrains.Year
                ? year
                : Expression.Add(Expression.Multiply(year, Expression.Constant(100)), month);
            return (Expression.Convert(key, typeof(int?)), null, column.Grain == ReportGrains.Month);
        }

        if (type.IsEnum)
        {
            return (Expression.Convert(Expression.Convert(member, typeof(int)), typeof(int?)), type, false);
        }

        return (AsNullable(member, property.PropertyType), null, false);
    }

    /// <summary>Every slot is nullable: a group with nothing in a column answers nothing, not zero.</summary>
    private static Expression AsNullable(Expression member, Type type) =>
        type.IsValueType && Nullable.GetUnderlyingType(type) is null
            ? Expression.Convert(member, typeof(Nullable<>).MakeGenericType(type))
            : member;

    private static ReportBuffer.Slot SlotFor(Type type, BlueprintColumn column)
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

        var bare = System.Nullable.GetUnderlyingType(type) ?? type;
        return bare switch
        {
            _ when bare == typeof(string) => ReportBuffer.Slot.Text,
            _ when bare == typeof(decimal) || bare == typeof(double) => ReportBuffer.Slot.Number,
            _ when bare == typeof(DateOnly) => ReportBuffer.Slot.Date,
            _ when bare == typeof(DateTime) => ReportBuffer.Slot.Time,
            _ when bare == typeof(bool) => ReportBuffer.Slot.Flag,
            _ => ReportBuffer.Slot.Count,
        };
    }

    private static ReportColumn Reported(BlueprintColumn column, IReadOnlyDictionary<string, ReportField> visible)
    {
        var field = column.Field is { } key && visible.TryGetValue(key, out var found) ? found : null;
        var type = column.Type
            ?? (column.Aggregate is { } aggregate && ReportAggregates.IsCount(aggregate) ? ReportColumnTypes.Number : null)
            ?? (column.Group && column.Grain == ReportGrains.Month ? ReportColumnTypes.Month : null)
            ?? (column.Group && column.Grain == ReportGrains.Year ? ReportColumnTypes.Number : null)
            ?? field?.Type
            ?? ReportColumnTypes.Number;

        return new ReportColumn(
            column.Key,
            column.Label ?? field?.Label ?? column.Key,
            type,
            column.Total,
            Vocabulary: field?.Vocabulary);
    }

    /* ── Projecting, grouping, aggregating ───────────────────────────────── */

    private static Expression<Func<TRow, ReportBuffer>> Project<TRow>(IReadOnlyList<PlannedColumn> columns, ParameterExpression row)
        where TRow : class, new()
    {
        var bindings = columns.Select(column =>
            (MemberBinding)Expression.Bind(column.Property, Cast(Rebind(column.Value, row), column.Property.PropertyType)));
        return Expression.Lambda<Func<TRow, ReportBuffer>>(
            Expression.MemberInit(Expression.New(typeof(ReportBuffer)), bindings),
            row);
    }

    /// <summary>
    /// A grouped query. With no keys it groups the whole result into one — which is how the totals
    /// are worked out. The composite key is a tuple built with the member metadata an anonymous
    /// type carries, which is what lets EF Core translate it as a composite GROUP BY.
    /// </summary>
    private static IQueryable<ReportBuffer> Shape<TRow>(
        IQueryable<TRow> rows,
        QueryPlan<TRow> plan,
        IReadOnlyList<PlannedColumn> keys,
        IReadOnlyList<PlannedColumn> columns,
        Func<PlannedColumn, string> aggregateOf)
        where TRow : class, new()
    {
        var row = Expression.Parameter(typeof(TRow), "r");
        Expression keyBody = keys.Count switch
        {
            0 => Expression.Constant(1),
            1 => Rebind(keys[0].Value, row),
            _ => Composite(keys, row),
        };

        var keySelector = Expression.Lambda(keyBody, row);
        var group = Expression.Parameter(typeof(IGrouping<,>).MakeGenericType(keyBody.Type, typeof(TRow)), "g");
        var key = Expression.Property(group, "Key");

        // The key columns keep the order they have in the report, so the nth key met here is the
        // nth part of the tuple the rows were grouped by.
        var bindings = new List<MemberBinding>(columns.Count);
        var keyAt = 0;
        foreach (var column in columns)
        {
            var value = column.IsKey
                ? keys.Count == 1 ? key : Expression.Property(key, $"Item{++keyAt}")
                : Aggregate<TRow>(aggregateOf(column), column.Value, group);
            bindings.Add(Expression.Bind(column.Property, Cast(value, column.Property.PropertyType)));
        }

        var selector = Expression.Lambda(Expression.MemberInit(Expression.New(typeof(ReportBuffer)), bindings), group);

        var grouped = Expression.Call(
            typeof(Queryable),
            nameof(Queryable.GroupBy),
            [typeof(TRow), keyBody.Type],
            rows.Expression,
            Expression.Quote(keySelector));

        var projected = Expression.Call(
            typeof(Queryable),
            nameof(Queryable.Select),
            [group.Type, typeof(ReportBuffer)],
            grouped,
            Expression.Quote(selector));

        return rows.Provider.CreateQuery<ReportBuffer>(projected);
    }

    private static Expression Composite(IReadOnlyList<PlannedColumn> keys, ParameterExpression row)
    {
        var types = keys.Select(key => key.Value.ReturnType).ToArray();
        var type = types.Length switch
        {
            2 => typeof(Tuple<,>).MakeGenericType(types),
            3 => typeof(Tuple<,,>).MakeGenericType(types),
            4 => typeof(Tuple<,,,>).MakeGenericType(types),
            _ => throw new InvalidOperationException("A report groups by at most four columns."),
        };

        return Expression.New(
            type.GetConstructors().Single(),
            keys.Select(key => Rebind(key.Value, row)),
            Enumerable.Range(1, types.Length).Select(index => (MemberInfo)type.GetProperty($"Item{index}")!).ToArray());
    }

    /// <summary>One aggregate over the rows of a group.</summary>
    private static Expression Aggregate<TRow>(string aggregate, LambdaExpression selector, ParameterExpression group)
        where TRow : class, new()
    {
        var valueType = selector.ReturnType;
        switch (aggregate)
        {
            case ReportAggregates.Count:
                return Expression.Call(Of(nameof(Enumerable.Count), 1, 1).MakeGenericMethod(typeof(TRow)), group);

            case ReportAggregates.CountDistinct:
                // Select has two overloads of this shape; the one wanted takes a plain selector,
                // not the one that is also handed the row's position.
                var select = typeof(Enumerable).GetMethods()
                    .Single(method => method.Name == nameof(Enumerable.Select)
                        && method.GetGenericArguments().Length == 2
                        && method.GetParameters().Length == 2
                        && method.GetParameters()[1].ParameterType.GetGenericArguments().Length == 2);
                var picked = Expression.Call(select.MakeGenericMethod(typeof(TRow), valueType), group, selector);
                var distinct = Expression.Call(Of(nameof(Enumerable.Distinct), 1, 1).MakeGenericMethod(valueType), picked);
                return Expression.Call(Of(nameof(Enumerable.Count), 1, 1).MakeGenericMethod(valueType), distinct);

            case ReportAggregates.Min:
            case ReportAggregates.Max:
                // Min and max keep the column's own type: the earliest date, the biggest amount.
                var extreme = typeof(Enumerable).GetMethods()
                    .Single(method => method.Name == (aggregate == ReportAggregates.Min ? nameof(Enumerable.Min) : nameof(Enumerable.Max))
                        && method.GetGenericArguments().Length == 2
                        && method.GetParameters().Length == 2
                        && method.GetParameters()[1].ParameterType.IsGenericType
                        && method.GetParameters()[1].ParameterType.GetGenericTypeDefinition() == typeof(Func<,>));
                return Expression.Call(extreme.MakeGenericMethod(typeof(TRow), valueType), group, selector);

            default:
                // Adding up and averaging are decimal whatever they were: a count of pieces summed
                // is still an amount, and an average of integers is not an integer.
                var name = aggregate == ReportAggregates.Average ? nameof(Enumerable.Average) : nameof(Enumerable.Sum);
                var money = Expression.Lambda(Cast(selector.Body, typeof(decimal?)), selector.Parameters);
                var over = typeof(Enumerable).GetMethods()
                    .Single(method => method.Name == name
                        && method.GetGenericArguments().Length == 1
                        && method.GetParameters().Length == 2
                        && method.GetParameters()[1].ParameterType == typeof(Func<,>).MakeGenericType(method.GetGenericArguments()[0], typeof(decimal?)));
                return Expression.Call(over.MakeGenericMethod(typeof(TRow)), group, money);
        }

        static MethodInfo Of(string name, int generics, int parameters) =>
            typeof(Enumerable).GetMethods()
                .Single(method => method.Name == name
                    && method.GetGenericArguments().Length == generics
                    && method.GetParameters().Length == parameters);
    }

    private static Expression Rebind(LambdaExpression lambda, ParameterExpression row) =>
        new Swap(lambda.Parameters[0], row).Visit(lambda.Body)!;

    private sealed class Swap(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : node;
    }

    private static Expression Cast(Expression value, Type type) =>
        value.Type == type ? value : Expression.Convert(value, type);

    /* ── Sorting ─────────────────────────────────────────────────────────── */

    /// <summary>The blueprint's order, over the slots the values landed in; else the first column.</summary>
    private static IQueryable<ReportBuffer> Sort(
        IQueryable<ReportBuffer> shaped,
        IReadOnlyList<PlannedColumn> columns,
        ReportBlueprint blueprint)
    {
        var wanted = blueprint.Sort
            .Select(sort => (Sort: sort, Column: columns.FirstOrDefault(column => column.Source.Key == sort.Key)))
            .Where(pair => pair.Column is not null)
            .ToList();

        if (wanted.Count == 0)
        {
            wanted = [(new BlueprintSort { Key = columns[0].Source.Key }, columns[0])];
        }

        var query = shaped;
        for (var index = 0; index < wanted.Count; index++)
        {
            var (sort, column) = wanted[index];
            var buffer = Expression.Parameter(typeof(ReportBuffer), "b");
            var selector = Expression.Lambda(Expression.Property(buffer, column!.Property), buffer);
            var method = (index, sort.Descending) switch
            {
                (0, false) => nameof(Queryable.OrderBy),
                (0, true) => nameof(Queryable.OrderByDescending),
                (_, false) => nameof(Queryable.ThenBy),
                (_, true) => nameof(Queryable.ThenByDescending),
            };

            query = query.Provider.CreateQuery<ReportBuffer>(Expression.Call(
                typeof(Queryable),
                method,
                [typeof(ReportBuffer), column.Property.PropertyType],
                query.Expression,
                Expression.Quote(selector)));
        }

        return query;
    }

    /* ── Reading the buffers back ────────────────────────────────────────── */

    private static IReadOnlyDictionary<string, object?> Read(ReportBuffer buffer, IReadOnlyList<PlannedColumn> columns)
    {
        var row = new Dictionary<string, object?>(columns.Count, StringComparer.Ordinal);
        foreach (var column in columns)
        {
            row[column.Source.Key] = Value(column.Property.GetValue(buffer), column);
        }

        return row;
    }

    private static object? Value(object? raw, PlannedColumn column) => raw switch
    {
        null => null,
        int number when column.IsMonthKey =>
            $"{number / 100:0000}-{number % 100:00}",
        int number when column.EnumType is { } type =>
            FilterOperators.EnumWireName((Enum)Enum.ToObject(type, number)),
        _ => raw,
    };

    /* ── Totals and figures ──────────────────────────────────────────────── */

    private static async Task<IReadOnlyDictionary<string, object?>> TotalsAsync<TRow>(
        IQueryable<TRow> filtered,
        QueryPlan<TRow> plan,
        CancellationToken cancellationToken)
        where TRow : class, new()
    {
        var wanted = plan.Columns.Where(column => column.IsTotalled && !column.IsKey).ToList();
        if (wanted.Count == 0)
        {
            return NoTotals;
        }

        // Over everything, in one row: the sum of the sums, the average of all the rows — never an
        // average of averages, and never only the page that was read.
        var buffer = await Shape(filtered, plan, [], wanted, column => column.Aggregate ?? ReportAggregates.Sum)
            .FirstOrDefaultAsync(cancellationToken);

        return buffer is null ? NoTotals : Read(buffer, wanted).ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
    }

    private static IReadOnlyList<ReportFigure> Figures(
        IReadOnlyList<PlannedColumn> columns,
        IReadOnlyDictionary<string, object?> totals) =>
        [
            .. columns
                .Where(column => column.Source.Figure)
                .Select(column => new ReportFigure(
                    column.Source.Key,
                    column.Reported.Label,
                    totals.GetValueOrDefault(column.Source.Key),
                    column.Reported.Type)),
        ];

    private static ReportChart? Chart(IReadOnlyList<PlannedColumn> columns, ReportBlueprint blueprint)
    {
        if (blueprint.Chart is not { } chart)
        {
            return null;
        }

        var keys = columns.Select(column => column.Source.Key).ToHashSet(StringComparer.Ordinal);
        var values = chart.Values.Where(keys.Contains).ToList();
        return keys.Contains(chart.Label) && values.Count > 0
            ? new ReportChart(chart.Kind, chart.Label, values)
            : null;
    }
}
