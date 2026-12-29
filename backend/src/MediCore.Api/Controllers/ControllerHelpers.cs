using System.Globalization;
using MediCore.Application.Common.Grid;
using MediCore.Domain.Common;

namespace MediCore.Api.Controllers;

internal static class GridRequests
{
    private static readonly HashSet<string> Known = new(StringComparer.OrdinalIgnoreCase)
    {
        "startRow", "endRow", "sortColumn", "sortDirection", "filters", "columns", "searchText", "export",
    };

    /// <summary>Reads the grid contract from the query string; everything else becomes a candidate grid parameter.</summary>
    public static GridRequest ToGridRequest(this HttpRequest request)
    {
        var query = request.Query;
        return new GridRequest
        {
            StartRow = Int(query, "startRow", 0),
            EndRow = Int(query, "endRow", 50),
            SortColumn = Text(query, "sortColumn"),
            SortDirection = Text(query, "sortDirection"),
            Filters = Text(query, "filters"),
            Columns = Text(query, "columns"),
            SearchText = Text(query, "searchText"),
            Export = bool.TryParse(Text(query, "export"), out var export) && export,
            Extra = query.Where(p => !Known.Contains(p.Key)).ToDictionary(p => p.Key, p => (string?)p.Value.ToString(), StringComparer.OrdinalIgnoreCase),
        };
    }

    private static string? Text(IQueryCollection query, string key) =>
        query.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value.ToString() : null;

    private static int Int(IQueryCollection query, string key, int fallback)
    {
        var text = Text(query, key);
        if (text is null)
        {
            return fallback;
        }

        return int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
            ? value
            : throw ValidationFailedException.ForField(key, $"{key} must be a whole number.");
    }
}

/// <summary>The refresh token cookie: HttpOnly, Secure, SameSite=Strict, scoped to /api/auth.</summary>
internal static class RefreshCookie
{
    public const string Name = "medicore_rt";
    public const string Path = "/api/auth";

    public static string? Read(HttpRequest request) => request.Cookies[Name];

    public static void Write(HttpResponse response, string token, DateTime expiresAt) =>
        response.Cookies.Append(Name, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Strict,
            Path = Path,
            Expires = new DateTimeOffset(expiresAt, TimeSpan.Zero),
            IsEssential = true,
        });

    public static void Clear(HttpResponse response) =>
        response.Cookies.Delete(Name, new CookieOptions { HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = Path });
}
