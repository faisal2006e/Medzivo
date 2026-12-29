using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.People;
using MediCore.Application.Features.Settings;
using MediCore.Domain.Common;

namespace MediCore.Application.Tests.Grid;

/// <summary>Ported from NSS GridRegistryTests, adapted to property-mapped definitions.</summary>
public sealed class GridRegistryTests
{
    private static GridDefinition<ProductRow> Valid(Func<GridDefinition<ProductRow>, GridDefinition<ProductRow>>? change = null)
    {
        var definition = TestGrid.Definition();
        return change is null ? definition : change(definition);
    }

    private static GridDefinition<ProductRow> With(IReadOnlyList<GridColumn>? columns = null, GridSort? sort = null, IReadOnlyList<string>? search = null, string? id = null) => new()
    {
        Id = id ?? "test-products",
        ViewPermissions = [Permissions.Patient.View],
        DefaultSort = sort ?? new GridSort("name", GridSort.Ascending),
        SearchColumns = search ?? [],
        Columns = columns ?? [GridColumn.Number("id"), GridColumn.Text("name")],
        Source = _ => Enumerable.Empty<ProductRow>().AsQueryable(),
    };

    [Fact]
    public void A_valid_grid_registers_and_is_retrievable()
    {
        var registry = new GridRegistry([Valid()]);

        registry.Has("test-products").ShouldBeTrue();
        registry.Get("test-products").Id.ShouldBe("test-products");
    }

    [Fact]
    public void An_unknown_grid_is_a_400_not_a_crash() =>
        Should.Throw<ValidationFailedException>(() => new GridRegistry([]).Get("nope")).Code.ShouldBe(ErrorCodes.GridNotFound);

    [Fact]
    public void A_duplicate_id_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(), With()]));

    [Theory]
    [InlineData("Products")]
    [InlineData("products_list")]
    [InlineData("products;drop")]
    [InlineData("")]
    public void A_non_kebab_case_id_is_refused(string id) =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(id: id)]));

    [Fact]
    public void A_hostile_column_name_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(columns: [GridColumn.Number("id"), GridColumn.Text("name]; DROP TABLE x --")])]));

    [Fact]
    public void A_column_without_a_matching_property_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(columns: [GridColumn.Number("id"), GridColumn.Text("name"), GridColumn.Text("colour")])]));

    [Fact]
    public void A_column_type_that_does_not_match_its_property_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(columns: [GridColumn.Number("id"), GridColumn.Number("name")])]));

    [Fact]
    public void A_default_sort_on_a_column_that_does_not_exist_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(sort: new GridSort("price", GridSort.Ascending))]));

    [Fact]
    public void A_default_sort_on_an_unsortable_column_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(
            columns: [GridColumn.Number("id"), GridColumn.Text("name") with { Sortable = false }])]));

    [Fact]
    public void A_search_column_that_does_not_exist_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(search: ["category"])]));

    [Fact]
    public void A_non_text_search_column_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(search: ["id"])]));

    [Fact]
    public void A_grid_without_an_id_column_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(columns: [GridColumn.Text("name")])]));

    [Fact]
    public void A_grid_with_no_columns_is_refused() =>
        Should.Throw<InvalidOperationException>(() => new GridRegistry([With(columns: [])]));

    [Fact]
    public void A_grid_without_a_view_permission_is_refused_unless_it_is_reference_data()
    {
        var noPermission = new GridDefinition<ProductRow>
        {
            Id = "no-permission",
            DefaultSort = new GridSort("name", GridSort.Ascending),
            Columns = [GridColumn.Number("id"), GridColumn.Text("name")],
            Source = _ => Enumerable.Empty<ProductRow>().AsQueryable(),
        };
        Should.Throw<InvalidOperationException>(() => new GridRegistry([noPermission]));

        var referenceData = new GridDefinition<ProductRow>
        {
            Id = "reference-data",
            AnyAuthenticatedUser = true,
            DefaultSort = new GridSort("name", GridSort.Ascending),
            Columns = [GridColumn.Number("id"), GridColumn.Text("name")],
            Source = _ => Enumerable.Empty<ProductRow>().AsQueryable(),
        };
        new GridRegistry([referenceData]).Has("reference-data").ShouldBeTrue();
    }

    [Fact]
    public void The_shipped_grids_are_valid()
    {
        var registry = new GridRegistry([UsersGrid.Definition, RolesGrid.Definition, EmployeesGrid.Definition, BranchesGrid.Definition]);
        registry.All.Select(g => g.Id).Order().ShouldBe(["branches", "employees", "roles", "users"]);
    }
}
