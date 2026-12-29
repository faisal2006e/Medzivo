using MediCore.Application.Common.Grid;

namespace MediCore.Application.Tests.Grid;

/// <summary>
/// The expression builder, run over LINQ-to-Objects. SQL-specific behaviour (LIKE, collation)
/// is covered against PostgreSQL in the integration tests.
/// </summary>
public sealed class GridQueryBuilderTests
{
    // A business five hours ahead of UTC (e.g. Asia/Karachi): a day starts at 19:00 UTC the day before.
    private static readonly Func<DateOnly, DateTime> DayStartUtc = day => day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc).AddHours(-5);

    private static readonly GridDefinition<ProductRow> Definition = TestGrid.Definition();

    private static List<int> Ids(string filters, string? search = null, bool canSeeCost = false)
    {
        var visible = TestGrid.Visible(canSeeCost);
        var parsed = FilterParser.Parse(filters, Definition, visible);
        var query = GridQueryBuilder.ApplyFilters(TestGrid.Rows().AsQueryable(), Definition, parsed.Groups, DayStartUtc);
        query = GridQueryBuilder.ApplySearch(query, Definition, search, visible);
        return query.Select(r => r.Id).Order().ToList();
    }

    [Fact]
    public void Contains_matches_a_substring() =>
        Ids("""[{"col":"name","type":"contains","value":"Cola"}]""").ShouldBe([1, 5]);

    [Fact]
    public void Negative_operators_include_null_rows()
    {
        Ids("""[{"col":"category","type":"notContains","value":"Bev"}]""").ShouldBe([2, 3, 4]);
        Ids("""[{"col":"category","type":"notEquals","value":"Snacks"}]""").ShouldBe([1, 3, 4, 5]);
        Ids("""[{"col":"cost","type":"notEquals","value":"150"}]""", canSeeCost: true).ShouldBe([2, 3, 4, 5]);
    }

    [Fact]
    public void Blank_means_null_or_empty_and_not_blank_means_neither()
    {
        Ids("""[{"col":"category","type":"blank"}]""").ShouldBe([3, 4]);
        Ids("""[{"col":"category","type":"notBlank"}]""").ShouldBe([1, 2, 5]);
        Ids("""[{"col":"launched","type":"blank"}]""").ShouldBe([2, 5]);
    }

    [Fact]
    public void Numbers_compare_as_numbers_not_text()
    {
        Ids("""[{"col":"price","type":"equals","value":"180"}]""").ShouldBe([1]);
        Ids("""[{"col":"price","type":"greaterThan","value":"180"}]""").ShouldBe([3, 5]);
        Ids("""[{"col":"price","type":"lessThanOrEqual","value":"120"}]""").ShouldBe([2, 4]);
    }

    [Fact]
    public void A_fractional_value_against_an_integer_column_is_not_truncated()
    {
        Ids("""[{"col":"stock","type":"equals","value":"13.5"}]""").ShouldBeEmpty();
        Ids("""[{"col":"stock","type":"greaterThan","value":"12.5"}]""").ShouldBe([1, 3, 4]);
    }

    [Fact]
    public void Between_is_inclusive_on_both_ends() =>
        Ids("""[{"col":"price","type":"between","value":"120","valueTo":"190"}]""").ShouldBe([1, 4, 5]);

    [Fact]
    public void Booleans_and_uuids_compare_by_equality()
    {
        Ids("""[{"col":"isActive","type":"equals","value":"false"}]""").ShouldBe([3]);
        Ids("""[{"col":"ref","type":"equals","value":"11111111-1111-1111-1111-111111111111"}]""").ShouldBe([1]);
    }

    [Fact]
    public void A_date_column_compares_calendar_days() =>
        Ids("""[{"col":"launched","type":"lessThan","value":"2026-01-10"}]""").ShouldBe([3]);

    [Fact]
    public void A_date_against_a_timestamp_compares_whole_business_days()
    {
        // Business day 13 Sep = [12 Sep 19:00Z, 13 Sep 19:00Z): row 1 (12 Sep 20:30Z) and row 3 (13 Sep 12:00Z) are in it,
        // row 2 (12 Sep 19:30Z) too; row 4 and 5 are earlier days.
        Ids("""[{"col":"createdAt","type":"equals","value":"2026-09-13"}]""").ShouldBe([1, 2, 3]);
        Ids("""[{"col":"createdAt","type":"lessThan","value":"2026-09-13"}]""").ShouldBe([4, 5]);
        Ids("""[{"col":"createdAt","type":"greaterThan","value":"2026-09-12"}]""").ShouldBe([1, 2, 3]);
        Ids("""[{"col":"createdAt","type":"notEquals","value":"2026-09-13"}]""").ShouldBe([4, 5]);
    }

    [Fact]
    public void A_full_instant_compares_as_an_instant() =>
        Ids("""[{"col":"createdAt","type":"greaterThanOrEqual","value":"2026-09-12T20:00:00Z"}]""").ShouldBe([1, 3]);

    [Fact]
    public void A_nullable_timestamp_not_equal_to_a_day_includes_nulls() =>
        Ids("""[{"col":"soldAt","type":"notEquals","value":"2026-09-13"}]""").ShouldBe([1, 3, 4, 5]);

    [Fact]
    public void An_or_group_applies_within_a_column_and_columns_are_anded()
    {
        // category = Beverages AND (price < 185 OR price > 189)
        Ids("""
            [{"col":"category","type":"equals","value":"Beverages","operatorType":"and"},
             {"col":"price","type":"lessThan","value":"185","operatorType":"or"},
             {"col":"price","type":"greaterThan","value":"189","operatorType":"or"}]
            """).ShouldBe([1, 5]);

        // "or" on two DIFFERENT columns still ANDs the columns: Beverages AND price < 185 AND stock < 5.
        Ids("""
            [{"col":"category","type":"equals","value":"Beverages","operatorType":"and"},
             {"col":"price","type":"lessThan","value":"185","operatorType":"or"},
             {"col":"stock","type":"lessThan","value":"5","operatorType":"or"}]
            """).ShouldBeEmpty();
    }

    [Fact]
    public void Search_is_an_or_over_the_search_columns()
    {
        Ids("[]", search: "snack").ShouldBeEmpty(); // case-sensitive in memory; PostgreSQL's collation is not
        Ids("[]", search: "Snack").ShouldBe([2]);
        Ids("[]", search: "Bread").ShouldBe([4]);
        Ids("[]", search: "   ").ShouldBe([1, 2, 3, 4, 5]);
    }

    [Fact]
    public void Text_operators_work_on_number_columns_through_their_text_form() =>
        Ids("""[{"col":"price","type":"startsWith","value":"25"}]""").ShouldBe([3]);

    [Fact]
    public void Sorting_puts_nulls_last_in_both_directions_and_breaks_ties_by_id()
    {
        var rows = TestGrid.Rows().AsQueryable();

        GridQueryBuilder.ApplySort(rows, Definition, new GridSort("launched", GridSort.Ascending)).Select(r => r.Id).ToList().ShouldBe([3, 1, 4, 2, 5]);
        GridQueryBuilder.ApplySort(rows, Definition, new GridSort("launched", GridSort.Descending)).Select(r => r.Id).ToList().ShouldBe([4, 1, 3, 2, 5]);
        GridQueryBuilder.ApplySort(rows, Definition, new GridSort("isActive", GridSort.Descending)).Select(r => r.Id).ToList().ShouldBe([1, 2, 4, 5, 3]);
    }

    [Fact]
    public void Projection_sets_only_the_requested_members()
    {
        var projected = GridQueryBuilder.ApplyProjection(TestGrid.Rows().AsQueryable(), Definition, ["id", "name"]).First();

        projected.Id.ShouldBe(1);
        projected.Name.ShouldBe("Cola 1.5L");
        projected.Price.ShouldBe(0m);
        projected.Category.ShouldBeNull();
    }

    [Fact]
    public void Declared_parameters_that_name_a_column_filter_by_equality() =>
        GridQueryBuilder.ApplyEquals(TestGrid.Rows().AsQueryable(), Definition, "stock", 24m).Select(r => r.Id).ToList().ShouldBe([1]);
}
