using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;

namespace MediCore.Application.Tests.Grid;

public sealed class ProductRow
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Category { get; set; }
    public decimal Price { get; set; }
    public decimal? Cost { get; set; }
    public int Stock { get; set; }
    public bool IsActive { get; set; }
    public DateOnly? Launched { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? SoldAt { get; set; }
    public Guid Ref { get; set; }
    public string? Notes { get; set; }
}

internal static class TestGrid
{
    public static GridDefinition<ProductRow> Definition(IQueryable<ProductRow>? rows = null) => new()
    {
        Id = "test-products",
        ViewPermissions = [Permissions.Patient.View],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["name", "category"],
        Columns =
        [
            GridColumn.Number("id"),
            GridColumn.Text("name"),
            GridColumn.Text("category"),
            GridColumn.Number("price"),
            GridColumn.Number("cost") with { RequiresPermission = Permissions.Lab.View },
            GridColumn.Number("stock"),
            GridColumn.Boolean("isActive"),
            GridColumn.Date("launched"),
            GridColumn.DateTime("createdAt"),
            GridColumn.DateTime("soldAt"),
            new GridColumn { Field = "ref", Type = GridColumnType.Uuid },
            GridColumn.Text("notes") with { Filterable = false, Sortable = false },
        ],
        Source = _ => rows ?? Enumerable.Empty<ProductRow>().AsQueryable(),
    };

    /// <summary>Everything except the permission-gated cost column.</summary>
    public static IReadOnlySet<string> Visible(bool canSeeCost = false)
    {
        var fields = Definition().Columns.Select(c => c.Field).ToHashSet(StringComparer.Ordinal);
        if (!canSeeCost)
        {
            fields.Remove("cost");
        }

        return fields;
    }

    public static List<ProductRow> Rows() =>
    [
        new() { Id = 1, Name = "Cola 1.5L", Category = "Beverages", Price = 180m, Cost = 150m, Stock = 24, IsActive = true, Launched = new DateOnly(2026, 1, 10), CreatedAt = Utc(2026, 9, 12, 20, 30), Ref = Guid.Parse("11111111-1111-1111-1111-111111111111") },
        new() { Id = 2, Name = "Lays Classic", Category = "Snacks", Price = 60m, Cost = 45m, Stock = 0, IsActive = true, Launched = null, CreatedAt = Utc(2026, 9, 12, 19, 30), SoldAt = Utc(2026, 9, 13, 5, 0) },
        new() { Id = 3, Name = "Milk 1L", Category = null, Price = 250.5m, Cost = null, Stock = 13, IsActive = false, Launched = new DateOnly(2025, 12, 31), CreatedAt = Utc(2026, 9, 13, 12, 0) },
        new() { Id = 4, Name = "Bread", Category = "", Price = 120m, Cost = 90m, Stock = 30, IsActive = true, Launched = new DateOnly(2026, 3, 1), CreatedAt = Utc(2026, 9, 10, 8, 0) },
        new() { Id = 5, Name = "Cola Zero", Category = "Beverages", Price = 190m, Cost = 160m, Stock = 3, IsActive = true, CreatedAt = Utc(2026, 9, 11, 8, 0) },
    ];

    public static DateTime Utc(int y, int m, int d, int h, int min) => new(y, m, d, h, min, 0, DateTimeKind.Utc);
}
