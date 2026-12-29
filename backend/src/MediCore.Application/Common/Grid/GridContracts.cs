using System.Text.Json.Serialization;

namespace MediCore.Application.Common.Grid;

/// <summary>The raw grid query, read from the query string of a list endpoint.</summary>
public sealed record GridRequest
{
    public int StartRow { get; init; }
    public int EndRow { get; init; } = 50;
    public string? SortColumn { get; init; }
    public string? SortDirection { get; init; }
    public string? Filters { get; init; }
    public string? Columns { get; init; }
    public string? SearchText { get; init; }
    public bool Export { get; init; }

    /// <summary>Every other query-string value; only parameters the grid declares are used.</summary>
    public IReadOnlyDictionary<string, string?> Extra { get; init; } = new Dictionary<string, string?>();
}

/// <summary>The grid response payload (inside the envelope's <c>response</c>).</summary>
public sealed record GridResult
{
    public required IReadOnlyList<IReadOnlyDictionary<string, object?>> Data { get; init; }
    public required int TotalRecords { get; init; }
    public required int RecordsFiltered { get; init; }
    public required int CurrentPage { get; init; }
    public required int PageSize { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<IgnoredFilter>? IgnoredFilters { get; init; }
}

public sealed record GridSortDto(string Column, string Direction);

/// <summary>One column as the ported grid's column chooser and settings hook see it.</summary>
public sealed record GridColumnAccessItemDto
{
    public required string Field { get; init; }
    public bool AllowedToView { get; init; } = true;
    public string? DisplayName { get; init; }
    public int? SortOrder { get; init; }
    public int? Width { get; init; }
    public string? AggregateType { get; init; }
    public bool? IsPinned { get; init; }
    public required string DataType { get; init; }
    public bool Filterable { get; init; }
    public bool Sortable { get; init; }
    public bool Exportable { get; init; }
    public string? Aggregate { get; init; }
}

public sealed record GridColumnAccessDto
{
    public required string GridId { get; init; }
    public required IReadOnlyList<GridColumnAccessItemDto> Columns { get; init; }
    public required GridSortDto DefaultSort { get; init; }
    public int MaxPageSize { get; init; }
    public int MaxExportRows { get; init; }
    public bool Exportable { get; init; }
    public DateTime? LastModified { get; init; }
}

/// <summary>A column setting as saved by a user (or an admin, for the system default). Null = inherit.</summary>
public sealed record ColumnSetting
{
    public required string Field { get; init; }
    public bool? AllowedToView { get; init; }
    public int? Width { get; init; }
    public int? SortOrder { get; init; }
    public string? AggregateType { get; init; }
    public bool? IsPinned { get; init; }
}

public sealed record SaveMyColumnsRequest
{
    public required string GridId { get; init; }
    public IReadOnlyList<ColumnSetting> Columns { get; init; } = [];
}

public sealed record SaveDefaultColumnsRequest
{
    public IReadOnlyList<ColumnSetting> Columns { get; init; } = [];
}

public sealed record GridVersionDto(string GridId, string Version);

public sealed record SavedCountDto(int Saved);

public sealed record ResetDto(bool Reset);
