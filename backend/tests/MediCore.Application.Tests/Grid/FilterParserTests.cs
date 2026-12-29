using MediCore.Application.Common.Grid;
using MediCore.Domain.Common;

namespace MediCore.Application.Tests.Grid;

/// <summary>Ported from NSS FilterParserTests (names kept where the behaviour is the same).</summary>
public sealed class FilterParserTests
{
    private static readonly GridDefinition<ProductRow> Definition = TestGrid.Definition();

    private static ParsedFilters Parse(string json, bool canSeeCost = false) =>
        FilterParser.Parse(json, Definition, TestGrid.Visible(canSeeCost));

    [Fact]
    public void An_or_on_one_column_does_not_swallow_another_columns_filter()
    {
        var parsed = Parse("""
            [{"col":"name","type":"contains","value":"cola","operatorType":"and"},
             {"col":"price","type":"greaterThan","value":"10","operatorType":"or"},
             {"col":"price","type":"lessThan","value":"20","operatorType":"or"}]
            """);

        parsed.Groups.Count.ShouldBe(2);
        parsed.Groups[0].Column.ShouldBe("name");
        parsed.Groups[0].IsOr.ShouldBeFalse();
        parsed.Groups[1].Column.ShouldBe("price");
        parsed.Groups[1].IsOr.ShouldBeTrue();
        parsed.Groups[1].Conditions.Count.ShouldBe(2);
    }

    [Fact]
    public void The_same_column_with_both_logics_makes_two_groups()
    {
        var parsed = Parse("""
            [{"col":"name","type":"contains","value":"a","operatorType":"and"},
             {"col":"name","type":"startsWith","value":"C","operatorType":"or"}]
            """);

        parsed.Groups.Count.ShouldBe(2);
        parsed.Groups.Select(g => g.IsOr).ShouldBe([false, true]);
    }

    [Theory]
    [InlineData("""[{"col":"nope","type":"equals","value":"1"}]""", ErrorCodes.GridColumnNotAllowed)]
    [InlineData("""[{"col":"notes","type":"contains","value":"x"}]""", ErrorCodes.GridColumnNotAllowed)]
    [InlineData("""[{"col":"name","type":"regex","value":"x"}]""", ErrorCodes.GridOperatorNotAllowed)]
    public void Client_errors_are_refused(string json, string code) =>
        Should.Throw<ValidationFailedException>(() => Parse(json)).Code.ShouldBe(code);

    [Fact]
    public void A_permission_restricted_column_is_indistinguishable_from_an_unknown_one()
    {
        var restricted = Should.Throw<ValidationFailedException>(() => Parse("""[{"col":"cost","type":"equals","value":"1"}]"""));
        var unknown = Should.Throw<ValidationFailedException>(() => Parse("""[{"col":"xyz","type":"equals","value":"1"}]"""));

        restricted.Code.ShouldBe(unknown.Code);
        restricted.Message.ShouldBe(unknown.Message.Replace("xyz", "cost", StringComparison.Ordinal));
    }

    [Fact]
    public void The_permission_holder_may_filter_the_restricted_column() =>
        Parse("""[{"col":"cost","type":"greaterThan","value":"100"}]""", canSeeCost: true).Groups.Count.ShouldBe(1);

    [Fact]
    public void Malformed_json_is_a_validation_error()
    {
        var ex = Should.Throw<ValidationFailedException>(() => Parse("[{\"col\":"));
        ex.Code.ShouldBe(ErrorCodes.ValidationError);
        ex.Fields!.ShouldContainKey("filters");
    }

    [Fact]
    public void Unusable_conditions_are_skipped_and_reported()
    {
        var parsed = Parse("""
            [{"col":"price","type":"equals","value":"abc"},
             {"col":"name","type":"greaterThan","value":"x"},
             {"col":"name","type":"contains","value":"  "},
             {"col":"isActive","type":"contains","value":"tr"}]
            """);

        parsed.Groups.ShouldBeEmpty();
        parsed.Ignored.Select(i => i.Reason).ShouldBe(
        [
            "value_not_a_number",
            "operator_greaterThan_not_valid_for_text",
            "empty_value",
            "operator_contains_not_valid_for_boolean",
        ]);
    }

    [Fact]
    public void A_skipped_condition_leaves_the_others_working()
    {
        var parsed = Parse("""
            [{"col":"price","type":"equals","value":"abc"},
             {"col":"name","type":"contains","value":"cola"}]
            """);

        parsed.Groups.Single().Column.ShouldBe("name");
        parsed.Ignored.Single().Col.ShouldBe("price");
    }

    [Fact]
    public void A_text_operator_on_a_number_column_keeps_the_value_as_text()
    {
        var condition = Parse("""[{"col":"price","type":"contains","value":"18"}]""").Groups.Single().Conditions.Single();
        condition.Value.ShouldBe("18");
    }

    [Theory]
    [InlineData("true", true)]
    [InlineData("True", true)]
    [InlineData("1", true)]
    [InlineData("yes", true)]
    [InlineData("false", false)]
    [InlineData("0", false)]
    [InlineData("No", false)]
    public void Booleans_accept_the_spellings_the_old_client_sends(string value, bool expected) =>
        FilterParser.Coerce(value, GridColumnType.Boolean).ShouldBe(expected);

    [Fact]
    public void Dates_and_times_coerce_to_real_types()
    {
        FilterParser.Coerce("2026-09-13", GridColumnType.Date).ShouldBe(new DateOnly(2026, 9, 13));
        FilterParser.Coerce("2026-09-13", GridColumnType.DateTime).ShouldBe(new DateOnly(2026, 9, 13));
        FilterParser.Coerce("2026-09-13T10:30:00Z", GridColumnType.DateTime).ShouldBe(new DateTime(2026, 9, 13, 10, 30, 0, DateTimeKind.Utc));
        FilterParser.Coerce("14:05", GridColumnType.Time).ShouldBe(new TimeOnly(14, 5));
        FilterParser.Coerce("11111111-1111-1111-1111-111111111111", GridColumnType.Uuid).ShouldBe(Guid.Parse("11111111-1111-1111-1111-111111111111"));
    }

    [Theory]
    [InlineData("13/09/2026", GridColumnType.Date)]
    [InlineData("25:99", GridColumnType.Time)]
    [InlineData("not-a-guid", GridColumnType.Uuid)]
    [InlineData("maybe", GridColumnType.Boolean)]
    [InlineData("1,5", GridColumnType.Number)]
    public void Unreadable_values_coerce_to_null(string value, GridColumnType type) =>
        FilterParser.Coerce(value, type).ShouldBeNull();

    [Fact]
    public void An_empty_number_is_not_zero() =>
        Parse("""[{"col":"price","type":"equals","value":""}]""").Ignored.Single().Reason.ShouldBe("empty_value");

    [Fact]
    public void G_12_Valueless_operators_need_no_value()
    {
        var parsed = Parse("""[{"col":"category","type":"blank"},{"col":"launched","type":"notBlank","value":""}]""");

        parsed.Groups.Count.ShouldBe(2);
        parsed.Groups.SelectMany(g => g.Conditions).Select(c => c.Operator).ShouldBe([FilterOperator.Blank, FilterOperator.NotBlank]);
    }

    [Fact]
    public void An_empty_payload_parses_to_nothing()
    {
        Parse("[]").Groups.ShouldBeEmpty();
        Parse("[]").Ignored.ShouldBeEmpty();
        FilterParser.Parse((string?)null, Definition, TestGrid.Visible()).Groups.ShouldBeEmpty();
        Parse("""[{"type":"equals","value":"x"}]""").Groups.ShouldBeEmpty();
    }

    [Fact]
    public void Unquoted_numbers_and_booleans_are_accepted()
    {
        var parsed = Parse("""[{"col":"price","type":"equals","value":180},{"col":"isActive","type":"equals","value":true}]""");

        parsed.Groups.SelectMany(g => g.Conditions).Select(c => c.Value).ShouldBe([180m, (object)true]);
    }

    [Fact]
    public void A_missing_operator_means_contains() =>
        Parse("""[{"col":"name","value":"cola"}]""").Groups.Single().Conditions.Single().Operator.ShouldBe(FilterOperator.Contains);

    [Theory]
    [InlineData("""[{"col":"price","type":"between","value":"10","valueTo":"20"}]""")]
    [InlineData("""[{"col":"price","type":"between","value":[10,20]}]""")]
    [InlineData("""[{"col":"price","type":"between","value":"10,20"}]""")]
    public void Between_takes_two_values(string json)
    {
        var condition = Parse(json).Groups.Single().Conditions.Single();

        condition.Value.ShouldBe(10m);
        condition.ValueTo.ShouldBe(20m);
    }

    [Fact]
    public void Between_without_a_second_value_is_skipped() =>
        Parse("""[{"col":"price","type":"between","value":"10"}]""").Ignored.Single().Reason.ShouldBe("between_requires_two_values");
}
