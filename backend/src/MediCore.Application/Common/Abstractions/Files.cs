namespace MediCore.Application.Common.Abstractions;

/// <summary>
/// Where uploaded files live — this server, the platform's storage, or the clinic's own bucket
/// (docs/26). Public ones (letter-pad pictures, the logo) are served under <c>/media/{reference}</c>.
/// </summary>
public interface IFileStorage
{
    /// <summary>Stores <paramref name="content"/> under a random name in <paramref name="folder"/>, wherever the clinic's files go now; returns the file's reference.</summary>
    Task<string> SaveAsync(Stream content, string folder, string extension, CancellationToken cancellationToken = default);

    /// <summary>Removes the file wherever it was written; one already gone, or a bucket that refuses, is only logged.</summary>
    Task DeleteAsync(string reference, CancellationToken cancellationToken = default);
}

/// <summary>
/// Files only the API hands out, after its permission check (patients' photos and documents) — kept apart from the
/// public ones, so no public address ever reaches them.
/// </summary>
public interface IPrivateFileStorage
{
    /// <summary>Stores <paramref name="content"/> under a random name in <paramref name="folder"/>, wherever the clinic's files go now; returns the file's reference.</summary>
    Task<string> SaveAsync(Stream content, string folder, string extension, CancellationToken cancellationToken = default);

    /// <summary>The stored file, or null when it is gone.</summary>
    Task<Stream?> OpenReadAsync(string reference, CancellationToken cancellationToken = default);

    Task DeleteAsync(string reference, CancellationToken cancellationToken = default);
}

/// <summary>A spreadsheet read as rows of header → text cells (xlsx via ClosedXML, or CSV).</summary>
public sealed record SpreadsheetRow(int RowNumber, IReadOnlyDictionary<string, string?> Cells)
{
    public string? Get(string column) =>
        Cells.TryGetValue(column, out var value) && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;
}

public interface ISpreadsheetReader
{
    /// <summary>Reads the first worksheet (or the CSV); the first non-empty row is the header row.</summary>
    Task<IReadOnlyList<SpreadsheetRow>> ReadAsync(Stream content, string fileName, int maxRows, CancellationToken cancellationToken = default);
}

public interface ISpreadsheetWriter
{
    /// <summary>A one-sheet workbook with a header row, optional example rows and column notes.</summary>
    byte[] Write(string sheetName, IReadOnlyList<(string Header, string Note)> columns, IReadOnlyList<IReadOnlyList<object?>> exampleRows);
}
