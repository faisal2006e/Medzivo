using System.Globalization;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Common.Lookups;

/// <summary>The query every searchable-dropdown endpoint accepts (docs/04-api.md §1.2).</summary>
public sealed record LookupRequest
{
    public const int MaxPageSize = 100;

    public string? Search { get; init; }
    public int Page { get; init; } = 1;
    public int PageSize { get; init; } = 20;

    /// <summary>CSV of ids whose labels are wanted (already-selected values); ignores search and paging.</summary>
    public string? Ids { get; init; }

    public bool IncludeInactive { get; init; }

    public string? Term => string.IsNullOrWhiteSpace(Search) ? null : Search.Trim();

    public IReadOnlyList<int> ParseIds() =>
        string.IsNullOrWhiteSpace(Ids)
            ? []
            : Ids.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(s => int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) ? id : (int?)null)
                .OfType<int>()
                .Distinct()
                .Take(MaxPageSize)
                .ToList();
}

/// <summary>Shape of the ported SearchableSelect's <c>SelectOption</c>.</summary>
public sealed record LookupItem(string Value, string Label, string? Badge = null, string? Hint = null, bool Disabled = false);

public sealed record LookupResult(IReadOnlyList<LookupItem> Items, bool HasMore);

public static class Lookup
{
    /// <summary>Pages an already filtered and ordered query; asks for one extra row to know whether there is more.</summary>
    public static async Task<LookupResult> PageAsync<T>(IQueryable<T> ordered, LookupRequest request, Func<T, LookupItem> map, CancellationToken cancellationToken)
    {
        var size = Math.Clamp(request.PageSize, 1, LookupRequest.MaxPageSize);
        var page = Math.Max(1, request.Page);
        var rows = await ordered.Skip((page - 1) * size).Take(size + 1).ToListAsync(cancellationToken);
        return new LookupResult(rows.Take(size).Select(map).ToList(), rows.Count > size);
    }

    public static string Id(int id) => id.ToString(CultureInfo.InvariantCulture);
}
