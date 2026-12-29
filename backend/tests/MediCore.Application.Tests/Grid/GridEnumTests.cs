using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;

namespace MediCore.Application.Tests.Grid;

public enum Movement : byte
{
    OpeningBalance = 1,
    AdjustmentIn = 2,
    AdjustmentOut = 3,
    TransferOut = 11,
    TransferIn = 12,
}

public sealed class MovementRow
{
    public int Id { get; set; }
    public Movement Type { get; set; }
    public Movement? Previous { get; set; }
}

/// <summary>Enum columns (Phase 2 ledgers and document statuses): names on the wire, values in the database.</summary>
public sealed class GridEnumTests
{
    private static readonly List<MovementRow> Rows =
    [
        new() { Id = 1, Type = Movement.OpeningBalance },
        new() { Id = 2, Type = Movement.AdjustmentIn, Previous = Movement.OpeningBalance },
        new() { Id = 3, Type = Movement.AdjustmentOut, Previous = Movement.AdjustmentIn },
        new() { Id = 4, Type = Movement.TransferOut, Previous = Movement.AdjustmentOut },
        new() { Id = 5, Type = Movement.TransferIn, Previous = Movement.TransferOut },
    ];

    private static readonly GridDefinition<MovementRow> Definition = new()
    {
        Id = "test-movements",
        ViewPermissions = [Permissions.Patient.View],
        DefaultSort = new GridSort("id", GridSort.Ascending),
        Params = new Dictionary<string, GridParam> { ["type"] = new(GridParamType.Text) },
        Columns = [GridColumn.Number("id"), GridColumn.Enum("type"), GridColumn.Enum("previous")],
        Source = _ => Rows.AsQueryable(),
    };

    private static readonly IReadOnlySet<string> Visible = new HashSet<string>(["id", "type", "previous"], StringComparer.Ordinal);

    private static (List<int> Ids, ParsedFilters Parsed) Run(string filters)
    {
        var parsed = FilterParser.Parse(filters, Definition, Visible);
        var ids = GridQueryBuilder.ApplyFilters(Rows.AsQueryable(), Definition, parsed.Groups, day => day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc))
            .Select(r => r.Id).Order().ToList();
        return (ids, parsed);
    }

    [Theory]
    [InlineData("adjustmentIn")]
    [InlineData("AdjustmentIn")]
    [InlineData(" adjustmentin ")]
    public void Equals_matches_the_name_in_any_case(string name) =>
        Run($$"""[{"col":"type","type":"equals","value":"{{name}}"}]""").Ids.ShouldBe([2]);

    [Fact]
    public void Text_operators_match_names_and_become_an_in_list()
    {
        Run("""[{"col":"type","type":"contains","value":"transfer"}]""").Ids.ShouldBe([4, 5]);
        Run("""[{"col":"type","type":"startsWith","value":"adjust"}]""").Ids.ShouldBe([2, 3]);
        Run("""[{"col":"type","type":"endsWith","value":"Out"}]""").Ids.ShouldBe([3, 4]);
        Run("""[{"col":"type","type":"like","value":"%ment%"}]""").Ids.ShouldBe([2, 3]);
        Run("""[{"col":"type","type":"contains","value":"nothing-like-it"}]""").Ids.ShouldBeEmpty();
    }

    [Fact]
    public void Negative_text_operators_on_a_nullable_enum_keep_the_null_rows() =>
        Run("""[{"col":"previous","type":"notContains","value":"adjustment"}]""").Ids.ShouldBe([1, 2, 5]);

    [Fact]
    public void Blank_on_a_nullable_enum_finds_the_nulls() =>
        Run("""[{"col":"previous","type":"blank"}]""").Ids.ShouldBe([1]);

    [Theory]
    [InlineData("equals", "2", "value_not_an_option")]
    [InlineData("equals", "sale", "value_not_an_option")]
    [InlineData("greaterThan", "adjustmentIn", "operator_greaterThan_not_valid_for_enum")]
    public void Numbers_unknown_names_and_ordering_are_ignored_with_a_reason(string op, string value, string reason)
    {
        var (ids, parsed) = Run($$"""[{"col":"type","type":"{{op}}","value":"{{value}}"}]""");

        ids.ShouldBe([1, 2, 3, 4, 5]);
        parsed.Ignored.ShouldHaveSingleItem().Reason.ShouldBe(reason);
    }

    [Fact]
    public void Enum_names_travel_in_camel_case() =>
        FilterOperators.EnumWireName(Movement.OpeningBalance).ShouldBe("openingBalance");

    [Fact]
    public void A_text_parameter_may_name_an_enum_column() =>
        Should.NotThrow(() => new GridRegistry([Definition]));
}
