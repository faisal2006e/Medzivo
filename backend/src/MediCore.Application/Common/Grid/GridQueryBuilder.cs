using System.Linq.Expressions;
using System.Reflection;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Common.Grid;

/// <summary>
/// Pure <see cref="IQueryable{T}"/> composition for a grid: filters, search, sort and the lean
/// projection become expression trees that EF Core translates to parameterized SQL. Column names
/// only ever come from the grid definition (whitelisted by <see cref="FilterParser"/>); values
/// are captured in closures, so EF sends them as parameters, never as SQL text.
/// </summary>
public static class GridQueryBuilder
{
    private static readonly MethodInfo StringContains = typeof(string).GetMethod(nameof(string.Contains), [typeof(string)])!;
    private static readonly MethodInfo StringStartsWith = typeof(string).GetMethod(nameof(string.StartsWith), [typeof(string)])!;
    private static readonly MethodInfo StringEndsWith = typeof(string).GetMethod(nameof(string.EndsWith), [typeof(string)])!;
    private static readonly MethodInfo LikeMethod = typeof(DbFunctionsExtensions)
        .GetMethod(nameof(DbFunctionsExtensions.Like), [typeof(DbFunctions), typeof(string), typeof(string)])!;

    /// <summary>Groups are ANDed; inside a group its own AND/OR applies.</summary>
    public static IQueryable<TRow> ApplyFilters<TRow>(
        IQueryable<TRow> source,
        GridDefinition<TRow> definition,
        IReadOnlyList<FilterGroup> groups,
        Func<DateOnly, DateTime> dayStartUtc)
        where TRow : class, new()
    {
        if (groups.Count == 0)
        {
            return source;
        }

        var row = Expression.Parameter(typeof(TRow), "r");
        Expression? body = null;
        foreach (var group in groups)
        {
            Expression? groupBody = null;
            foreach (var condition in group.Conditions)
            {
                var expression = Condition(row, definition, condition, dayStartUtc);
                groupBody = groupBody is null
                    ? expression
                    : group.IsOr ? Expression.OrElse(groupBody, expression) : Expression.AndAlso(groupBody, expression);
            }

            body = body is null ? groupBody : Expression.AndAlso(body, groupBody!);
        }

        return source.Where(Expression.Lambda<Func<TRow, bool>>(body!, row));
    }

    /// <summary>Equality predicates for declared parameters that name a column (e.g. <c>?roleId=4</c>).</summary>
    public static IQueryable<TRow> ApplyEquals<TRow>(IQueryable<TRow> source, GridDefinition<TRow> definition, string field, object value)
        where TRow : class, new()
    {
        var property = definition.FindProperty(field)
            ?? throw new InvalidOperationException($"Grid '{definition.Id}' has no property for '{field}'.");
        var row = Expression.Parameter(typeof(TRow), "r");
        var member = Expression.Property(row, property);
        var body = Expression.Equal(member, Parameter(ConvertTo(value, property.PropertyType), property.PropertyType));
        return source.Where(Expression.Lambda<Func<TRow, bool>>(body, row));
    }

    /// <summary>The grid's own search when it has one (<see cref="GridDefinition{TRow}.Search"/>), else <see cref="ApplySearch{TRow}"/>.</summary>
    public static async Task<IQueryable<TRow>> ApplySearchAsync<TRow>(
        IQueryable<TRow> source, GridDefinition<TRow> definition, string? searchText, IReadOnlySet<string> visibleFields, GridSourceContext context, CancellationToken cancellationToken)
        where TRow : class, new()
    {
        var term = searchText?.Trim();
        return definition.Search is { } search && !string.IsNullOrEmpty(term)
            ? source.Where(await search(context, term, cancellationToken))
            : ApplySearch(source, definition, term, visibleFields);
    }

    /// <summary>Free-text search: OR of "contains" over the grid's (visible) search columns.</summary>
    public static IQueryable<TRow> ApplySearch<TRow>(IQueryable<TRow> source, GridDefinition<TRow> definition, string? searchText, IReadOnlySet<string> visibleFields)
        where TRow : class, new()
    {
        var term = searchText?.Trim();
        if (string.IsNullOrEmpty(term))
        {
            return source;
        }

        var row = Expression.Parameter(typeof(TRow), "r");
        Expression? body = null;
        foreach (var field in definition.SearchColumns.Where(visibleFields.Contains))
        {
            var member = Expression.Property(row, definition.FindProperty(field)!);
            var expression = NotNullAnd(member, Expression.Call(member, StringContains, Parameter(term, typeof(string))));
            body = body is null ? expression : Expression.OrElse(body, expression);
        }

        return body is null ? source : source.Where(Expression.Lambda<Func<TRow, bool>>(body, row));
    }

    /// <summary>ORDER BY column (nulls last in both directions), then id as a stable tiebreaker.</summary>
    public static IQueryable<TRow> ApplySort<TRow>(IQueryable<TRow> source, GridDefinition<TRow> definition, GridSort sort)
        where TRow : class, new()
    {
        var property = definition.FindProperty(sort.Column)!;
        var row = Expression.Parameter(typeof(TRow), "r");
        var member = Expression.Property(row, property);
        var ordered = source;
        var first = true;

        if (IsNullable(property.PropertyType))
        {
            var isNull = Expression.Lambda(Expression.Equal(member, Expression.Constant(null, property.PropertyType)), row);
            ordered = OrderCall(ordered, isNull, typeof(bool), "OrderBy");
            first = false;
        }

        ordered = OrderCall(ordered, Expression.Lambda(member, row), property.PropertyType, first
            ? (sort.IsDescending ? "OrderByDescending" : "OrderBy")
            : (sort.IsDescending ? "ThenByDescending" : "ThenBy"));

        if (!string.Equals(sort.Column, "id", StringComparison.Ordinal))
        {
            var id = definition.FindProperty("id")!;
            ordered = OrderCall(ordered, Expression.Lambda(Expression.Property(row, id), row), id.PropertyType, "ThenBy");
        }

        return ordered;
    }

    /// <summary>
    /// WEB-316 lean payload: a second projection that sets only the requested members, so the SQL
    /// selects only those columns.
    /// </summary>
    public static IQueryable<TRow> ApplyProjection<TRow>(IQueryable<TRow> source, GridDefinition<TRow> definition, IReadOnlyList<string> fields)
        where TRow : class, new()
    {
        var row = Expression.Parameter(typeof(TRow), "r");
        var bindings = fields
            .Select(definition.FindProperty)
            .OfType<PropertyInfo>()
            .Select(p => (MemberBinding)Expression.Bind(p, Expression.Property(row, p)));
        var body = Expression.MemberInit(Expression.New(typeof(TRow)), bindings);
        return source.Select(Expression.Lambda<Func<TRow, TRow>>(body, row));
    }

    private static IQueryable<TRow> OrderCall<TRow>(IQueryable<TRow> source, LambdaExpression key, Type keyType, string method)
    {
        var call = Expression.Call(typeof(Queryable), method, [typeof(TRow), keyType], source.Expression, Expression.Quote(key));
        return source.Provider.CreateQuery<TRow>(call);
    }

    private static Expression Condition(ParameterExpression row, GridDefinition definition, FilterCondition condition, Func<DateOnly, DateTime> dayStartUtc)
    {
        var property = definition.FindProperty(condition.Column.Field)!;
        var member = Expression.Property(row, property);
        var type = property.PropertyType;

        switch (condition.Operator)
        {
            case FilterOperator.Blank:
                return Blank(member, type);
            case FilterOperator.NotBlank:
                return NotBlank(member, type);
        }

        if (condition.Column.Type == GridColumnType.Enum && condition.Value is string text)
        {
            return EnumTextCondition(member, type, condition.Operator, text);
        }

        if (condition.Operator.IsText())
        {
            return TextCondition(member, type, condition.Operator, (string)condition.Value!);
        }

        if (condition.Column.Type == GridColumnType.DateTime)
        {
            return DateTimeCondition(member, type, condition, dayStartUtc);
        }

        return Comparison(member, type, condition.Operator, condition.Value!, condition.ValueTo);
    }

    private static Expression TextCondition(MemberExpression member, Type type, FilterOperator op, string value)
    {
        // Numbers and uuids are compared through their text form (CONVERT(varchar, …) in SQL).
        var underlying = Nullable.GetUnderlyingType(type) ?? type;
        Expression text = type == typeof(string)
            ? member
            : Expression.Call(
                IsNullable(type) ? Expression.Property(member, "Value") : member,
                underlying.GetMethod(nameof(ToString), Type.EmptyTypes)!);
        var guard = type == typeof(string) || IsNullable(type) ? member : null;
        var parameter = Parameter(value, typeof(string));

        Expression Positive(Expression call) => guard is null ? call : NotNullAnd(guard, call);
        Expression Negative(Expression call) => guard is null ? Expression.Not(call) : Expression.OrElse(IsNull(guard), Expression.Not(call));

        return op switch
        {
            FilterOperator.Contains => Positive(Expression.Call(text, StringContains, parameter)),
            FilterOperator.NotContains => Negative(Expression.Call(text, StringContains, parameter)),
            FilterOperator.StartsWith => Positive(Expression.Call(text, StringStartsWith, parameter)),
            FilterOperator.EndsWith => Positive(Expression.Call(text, StringEndsWith, parameter)),
            FilterOperator.Like => Positive(Like(text, parameter)),
            FilterOperator.NotLike => Negative(Like(text, parameter)),
            _ => throw new InvalidOperationException($"{op} is not a text operator."),
        };
    }

    private static Expression Like(Expression text, Expression pattern) =>
        Expression.Call(LikeMethod, Expression.Constant(EF.Functions), text, pattern);

    /// <summary>
    /// A text operator on an enum column: pick the values whose (camelCase) names match, then
    /// filter with <c>IN (…)</c> — the database never sees names, only the stored values.
    /// </summary>
    private static Expression EnumTextCondition(MemberExpression member, Type type, FilterOperator op, string text)
    {
        var enumType = Nullable.GetUnderlyingType(type) ?? type;
        var like = op is FilterOperator.Like or FilterOperator.NotLike ? LikeToRegex(text) : null;
        bool Matches(string name) => op switch
        {
            FilterOperator.StartsWith => name.StartsWith(text, StringComparison.OrdinalIgnoreCase),
            FilterOperator.EndsWith => name.EndsWith(text, StringComparison.OrdinalIgnoreCase),
            FilterOperator.Like or FilterOperator.NotLike => like!.IsMatch(name),
            _ => name.Contains(text, StringComparison.OrdinalIgnoreCase),
        };

        var matching = Enum.GetValues(enumType).Cast<Enum>().Where(v => Matches(FilterOperators.EnumWireName(v))).ToList();
        var array = Array.CreateInstance(type, matching.Count);
        for (var i = 0; i < matching.Count; i++)
        {
            array.SetValue(matching[i], i);
        }

        var contains = Expression.Call(typeof(Enumerable), nameof(Enumerable.Contains), [type], Parameter(array, array.GetType()), member);
        var negative = op is FilterOperator.NotContains or FilterOperator.NotLike;
        if (!negative)
        {
            return contains;
        }

        return IsNullable(type) ? Expression.OrElse(IsNull(member), Expression.Not(contains)) : Expression.Not(contains);
    }

    private static System.Text.RegularExpressions.Regex LikeToRegex(string pattern) =>
        new("^" + System.Text.RegularExpressions.Regex.Escape(pattern).Replace("%", ".*", StringComparison.Ordinal).Replace("_", ".", StringComparison.Ordinal) + "$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));

    private static Expression Comparison(MemberExpression member, Type type, FilterOperator op, object value, object? valueTo)
    {
        var (left, operand) = Align(member, type, value);
        switch (op)
        {
            case FilterOperator.Equals:
                return Expression.Equal(left, operand);
            case FilterOperator.NotEquals:
                var notEqual = Expression.NotEqual(left, operand);
                return IsNullable(type) ? Expression.OrElse(IsNull(member), notEqual) : notEqual;
            case FilterOperator.GreaterThan:
                return Expression.GreaterThan(left, operand);
            case FilterOperator.GreaterThanOrEqual:
                return Expression.GreaterThanOrEqual(left, operand);
            case FilterOperator.LessThan:
                return Expression.LessThan(left, operand);
            case FilterOperator.LessThanOrEqual:
                return Expression.LessThanOrEqual(left, operand);
            case FilterOperator.Between:
                var (_, upper) = Align(member, type, valueTo!);
                return Expression.AndAlso(Expression.GreaterThanOrEqual(left, operand), Expression.LessThanOrEqual(left, upper));
            default:
                throw new InvalidOperationException($"{op} is not a comparison operator.");
        }
    }

    /// <summary>
    /// A DateTime column compared with a calendar day means the whole business day
    /// [start, next start) in UTC; a full instant compares as an instant.
    /// </summary>
    private static Expression DateTimeCondition(MemberExpression member, Type type, FilterCondition condition, Func<DateOnly, DateTime> dayStartUtc)
    {
        Expression Lower(object bound) => bound is DateOnly day
            ? Expression.GreaterThanOrEqual(member, Parameter(dayStartUtc(day), type))
            : Expression.GreaterThanOrEqual(member, Parameter((DateTime)bound, type));

        Expression Upper(object bound) => bound is DateOnly day
            ? Expression.LessThan(member, Parameter(dayStartUtc(day.AddDays(1)), type))
            : Expression.LessThanOrEqual(member, Parameter((DateTime)bound, type));

        var value = condition.Value!;
        if (value is not DateOnly date)
        {
            return condition.Operator == FilterOperator.Between
                ? Expression.AndAlso(Lower(value), Upper(condition.ValueTo!))
                : Comparison(member, type, condition.Operator, value, condition.ValueTo);
        }

        var start = Parameter(dayStartUtc(date), type);
        var end = Parameter(dayStartUtc(date.AddDays(1)), type);
        return condition.Operator switch
        {
            FilterOperator.Equals => Expression.AndAlso(Expression.GreaterThanOrEqual(member, start), Expression.LessThan(member, end)),
            FilterOperator.NotEquals => IsNullable(type)
                ? Expression.OrElse(IsNull(member), Expression.OrElse(Expression.LessThan(member, start), Expression.GreaterThanOrEqual(member, end)))
                : Expression.OrElse(Expression.LessThan(member, start), Expression.GreaterThanOrEqual(member, end)),
            FilterOperator.GreaterThan => Expression.GreaterThanOrEqual(member, end),
            FilterOperator.GreaterThanOrEqual => Expression.GreaterThanOrEqual(member, start),
            FilterOperator.LessThan => Expression.LessThan(member, start),
            FilterOperator.LessThanOrEqual => Expression.LessThan(member, end),
            FilterOperator.Between => Expression.AndAlso(Lower(date), Upper(condition.ValueTo!)),
            _ => throw new InvalidOperationException($"{condition.Operator} is not valid for a date."),
        };
    }

    /// <summary>
    /// Brings the member and the value to one type. A fractional number against an integer
    /// column compares both as decimal rather than silently truncating the value.
    /// </summary>
    private static (Expression Left, Expression Right) Align(MemberExpression member, Type type, object value)
    {
        var underlying = Nullable.GetUnderlyingType(type) ?? type;
        if (value is decimal number && underlying != typeof(decimal) && IsIntegral(underlying) && decimal.Truncate(number) != number)
        {
            var decimalType = IsNullable(type) ? typeof(decimal?) : typeof(decimal);
            return (Expression.Convert(member, decimalType), Parameter(number, decimalType));
        }

        return (member, Parameter(ConvertTo(value, type), type));
    }

    private static object? ConvertTo(object value, Type type)
    {
        var underlying = Nullable.GetUnderlyingType(type) ?? type;
        if (underlying.IsInstanceOfType(value))
        {
            return value;
        }

        if (underlying.IsEnum)
        {
            return value is string name
                ? FilterParser.TryParseEnum(underlying, name, out var parsed) ? parsed : throw new FormatException($"'{name}' is not a {underlying.Name}.")
                : Enum.ToObject(underlying, Convert.ChangeType(value, Enum.GetUnderlyingType(underlying), System.Globalization.CultureInfo.InvariantCulture));
        }

        return Convert.ChangeType(value, underlying, System.Globalization.CultureInfo.InvariantCulture);
    }

    private static Expression Blank(MemberExpression member, Type type) =>
        type == typeof(string)
            ? Expression.OrElse(IsNull(member), Expression.Equal(member, Expression.Constant(string.Empty)))
            : IsNullable(type) ? IsNull(member) : Expression.Constant(false);

    private static Expression NotBlank(MemberExpression member, Type type) =>
        type == typeof(string)
            ? Expression.AndAlso(Expression.NotEqual(member, Expression.Constant(null, type)), Expression.NotEqual(member, Expression.Constant(string.Empty)))
            : IsNullable(type) ? Expression.NotEqual(member, Expression.Constant(null, type)) : Expression.Constant(true);

    private static Expression IsNull(Expression member) => Expression.Equal(member, Expression.Constant(null, member.Type));

    private static Expression NotNullAnd(Expression member, Expression then) =>
        Expression.AndAlso(Expression.NotEqual(member, Expression.Constant(null, member.Type)), then);

    private static bool IsNullable(Type type) => !type.IsValueType || Nullable.GetUnderlyingType(type) is not null;

    private static bool IsIntegral(Type type) =>
        type == typeof(int) || type == typeof(long) || type == typeof(short) || type == typeof(byte);

    /// <summary>A value EF Core turns into a SQL parameter: a member access on a closure object.</summary>
    private static MemberExpression Parameter(object? value, Type type)
    {
        var holder = Activator.CreateInstance(typeof(Closure<>).MakeGenericType(type), value)!;
        return Expression.Property(Expression.Constant(holder), nameof(Closure<object>.Value));
    }

    private sealed class Closure<T>(T value)
    {
        public T Value { get; } = value;
    }
}
