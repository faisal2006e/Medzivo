using MediCore.Application.Common.Grid;
using MediCore.Application.Features.People;
using MediCore.Domain.Common;
using MediCore.Domain.People;
using MediCore.IntegrationTests.Infrastructure;

namespace MediCore.IntegrationTests;

/// <summary>The grid engine translated by EF Core and executed by PostgreSQL (collation, LIKE, paging, projection).</summary>
public sealed class GridOnPostgresTests(TestDatabase database) : IAsyncLifetime
{
    private readonly string _marker = ScopeExtensions.Unique("GX")[..10].ToUpperInvariant();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        await using var scope = database.Scope();
        var names = new[] { "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot 100%" };
        for (var i = 0; i < names.Length; i++)
        {
            var employee = new Employee($"{_marker}-{i}", $"{_marker} {names[i]}");
            employee.Update($"{_marker}-{i}", $"{_marker} {names[i]}", i % 2 == 0 ? "Reception" : null, null, null, null, new DateOnly(2026, 1, 1 + i), null);
            if (i == 5)
            {
                employee.Deactivate();
            }

            scope.Db().Employees.Add(employee);
        }

        await scope.Db().SaveChangesAsync(Ct);
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    private async Task<GridResult> Query(string filters, int endRow = 50, string? sortColumn = null, string? sortDirection = null, string? columns = null, string? search = null, Dictionary<string, string?>? extra = null)
    {
        await using var scope = database.Scope();
        var all = $$"""[{"col":"fullName","type":"startsWith","value":"{{_marker}}"}{{(filters.Length > 0 ? "," + filters : string.Empty)}}]""";
        return await scope.Get<GridService>().QueryAsync(EmployeesGrid.Id, new GridRequest
        {
            StartRow = 0,
            EndRow = endRow,
            SortColumn = sortColumn,
            SortDirection = sortDirection,
            Filters = all,
            Columns = columns,
            SearchText = search,
            Extra = extra ?? [],
        }, Ct);
    }

    private static List<string> Names(GridResult result) => result.Data.Select(r => (string)r["fullName"]!).ToList();

    [Fact]
    public async Task Contains_and_search_are_case_insensitive_on_sql_server()
    {
        (await Query("""{"col":"fullName","type":"contains","value":"charlie"}""")).RecordsFiltered.ShouldBe(1);
        (await Query(string.Empty, search: "BRAVO")).RecordsFiltered.ShouldBe(1);
    }

    [Fact]
    public async Task Like_honours_wildcards_but_contains_treats_them_as_text()
    {
        (await Query("""{"col":"fullName","type":"like","value":"%a_pha"}""")).RecordsFiltered.ShouldBe(1);
        (await Query("""{"col":"fullName","type":"contains","value":"100%"}""")).RecordsFiltered.ShouldBe(1);
        (await Query("""{"col":"fullName","type":"contains","value":"%"}""")).RecordsFiltered.ShouldBe(1);
    }

    [Fact]
    public async Task Sorting_paging_and_counts()
    {
        var page = await Query(string.Empty, endRow: 2, sortColumn: "fullName", sortDirection: "desc");

        Names(page).ShouldBe([$"{_marker} Foxtrot 100%", $"{_marker} Echo"]);
        page.RecordsFiltered.ShouldBe(6);
        page.TotalRecords.ShouldBeGreaterThanOrEqualTo(6);
        page.PageSize.ShouldBe(2);
        page.CurrentPage.ShouldBe(1);
    }

    [Fact]
    public async Task Lean_columns_return_only_what_was_asked_plus_identity()
    {
        var result = await Query(string.Empty, columns: "code");

        result.Data.ShouldAllBe(row => row.Keys.OrderBy(k => k).SequenceEqual(new[] { "code", "id", "isActive" }));
    }

    [Fact]
    public async Task Blank_and_not_blank_reach_sql_server()
    {
        (await Query("""{"col":"designation","type":"blank"}""")).RecordsFiltered.ShouldBe(3);
        (await Query("""{"col":"designation","type":"notBlank"}""")).RecordsFiltered.ShouldBe(3);
    }

    [Fact]
    public async Task Date_columns_filter_by_calendar_day()
    {
        var result = await Query("""{"col":"hireDate","type":"between","value":"2026-01-02","valueTo":"2026-01-03"}""", sortColumn: "hireDate");
        Names(result).ShouldBe([$"{_marker} Bravo", $"{_marker} Charlie"]);
    }

    [Fact]
    public async Task Declared_parameters_filter_by_equality() =>
        (await Query(string.Empty, extra: new Dictionary<string, string?> { ["isActive"] = "false" })).RecordsFiltered.ShouldBe(1);

    [Fact]
    public async Task Unusable_filters_are_reported_not_applied()
    {
        var result = await Query("""{"col":"hireDate","type":"equals","value":"yesterday"}""");

        result.RecordsFiltered.ShouldBe(6);
        result.IgnoredFilters.ShouldNotBeNull().Single().Reason.ShouldBe("value_not_a_date");
    }

    [Fact]
    public async Task An_unsortable_or_unknown_sort_column_is_refused() =>
        (await Should.ThrowAsync<ValidationFailedException>(() => Query(string.Empty, sortColumn: "salary"))).Code.ShouldBe(ErrorCodes.GridColumnNotAllowed);
}
