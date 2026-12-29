using System.Globalization;
using System.IO.Compression;
using System.Text;
using ClosedXML.Excel;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;

namespace MediCore.Infrastructure.Files;

/// <summary>
/// Reads the first worksheet of an .xlsx (ClosedXML) or a .csv as text cells keyed by header.
/// Every cell comes back as invariant text (numbers without grouping, dates as yyyy-MM-dd) and
/// the caller parses it — so a CSV and a workbook with the same content read the same.
/// </summary>
public sealed class SpreadsheetReader : ISpreadsheetReader
{
    public const int MaxColumns = 50;

    // A 5 MB workbook may not inflate past this, nor hold more parts than this (zip bombs).
    private const long MaxUncompressedBytes = 100L * 1024 * 1024;
    private const int MaxZipEntries = 1_000;

    public async Task<IReadOnlyList<SpreadsheetRow>> ReadAsync(Stream content, string fileName, int maxRows, CancellationToken cancellationToken = default)
    {
        await using var buffer = new MemoryStream();
        await content.CopyToAsync(buffer, cancellationToken);
        buffer.Position = 0;

        List<string?[]> grid = Path.GetExtension(fileName).ToLowerInvariant() switch
        {
            ".xlsx" => ReadWorkbook(buffer, maxRows),
            ".csv" => ReadCsv(buffer, maxRows),
            _ => throw ValidationFailedException.ForField("file", "Upload an Excel workbook (.xlsx) or a CSV file (.csv)."),
        };

        return ToRows(grid, maxRows);
    }

    /// <summary>First non-empty row = headers; later non-empty rows = data, numbered as in the sheet.</summary>
    private static List<SpreadsheetRow> ToRows(List<string?[]> grid, int maxRows)
    {
        var headerIndex = grid.FindIndex(r => r.Any(c => !string.IsNullOrWhiteSpace(c)));
        if (headerIndex < 0)
        {
            return [];
        }

        var headers = grid[headerIndex].Select(h => h?.Trim()).ToArray();
        var duplicate = headers.Where(h => !string.IsNullOrEmpty(h)).GroupBy(h => h!, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
        if (duplicate is not null)
        {
            throw ValidationFailedException.ForField("file", $"The column '{duplicate.Key}' appears more than once in the header row.");
        }

        var rows = new List<SpreadsheetRow>();
        for (var index = headerIndex + 1; index < grid.Count; index++)
        {
            var cells = grid[index];
            if (cells.All(string.IsNullOrWhiteSpace))
            {
                continue;
            }

            if (rows.Count == maxRows)
            {
                throw ValidationFailedException.ForField("file", $"The file has more than {maxRows:N0} rows. Split it into smaller files.");
            }

            var values = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
            for (var column = 0; column < headers.Length; column++)
            {
                if (!string.IsNullOrEmpty(headers[column]))
                {
                    values[headers[column]!] = column < cells.Length ? cells[column] : null;
                }
            }

            rows.Add(new SpreadsheetRow(index + 1, values));
        }

        return rows;
    }

    private static List<string?[]> ReadWorkbook(MemoryStream buffer, int maxRows)
    {
        EnsureSafeZip(buffer);
        try
        {
            using var workbook = new XLWorkbook(buffer);
            var sheet = workbook.Worksheets.FirstOrDefault()
                ?? throw ValidationFailedException.ForField("file", "The workbook has no worksheets.");
            var used = sheet.RangeUsed();
            if (used is null)
            {
                return [];
            }

            var lastRow = used.LastRow().RowNumber();
            var lastColumn = Math.Min(used.LastColumn().ColumnNumber(), MaxColumns);

            // Header + data rows + some blank rows; anything past that is over the limit anyway.
            lastRow = Math.Min(lastRow, maxRows + 1_000);
            var grid = new List<string?[]>(lastRow);
            for (var row = 1; row <= lastRow; row++)
            {
                var cells = new string?[lastColumn];
                for (var column = 1; column <= lastColumn; column++)
                {
                    cells[column - 1] = Text(sheet.Cell(row, column));
                }

                grid.Add(cells);
            }

            return grid;
        }
        catch (DomainException)
        {
            throw;
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or FormatException or ArgumentException or InvalidOperationException
                                       or DocumentFormat.OpenXml.Packaging.OpenXmlPackageException)
        {
            throw ValidationFailedException.ForField("file", "The file is not a valid Excel workbook (.xlsx).");
        }
    }

    private static void EnsureSafeZip(MemoryStream buffer)
    {
        try
        {
            using var zip = new ZipArchive(buffer, ZipArchiveMode.Read, leaveOpen: true);
            if (zip.Entries.Count > MaxZipEntries || zip.Entries.Sum(e => e.Length) > MaxUncompressedBytes)
            {
                throw ValidationFailedException.ForField("file", "The workbook is too large once unpacked.");
            }
        }
        catch (InvalidDataException)
        {
            throw ValidationFailedException.ForField("file", "The file is not a valid Excel workbook (.xlsx).");
        }
        finally
        {
            buffer.Position = 0;
        }
    }

    private static string? Text(IXLCell cell)
    {
        var value = cell.HasFormula ? cell.CachedValue : cell.Value;
        return value.Type switch
        {
            XLDataType.Blank => null,
            XLDataType.Text => value.GetText(),
            XLDataType.Boolean => value.GetBoolean() ? "true" : "false",
            XLDataType.Number => Number(value.GetNumber()),
            XLDataType.DateTime => value.GetDateTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            XLDataType.TimeSpan => value.GetTimeSpan().ToString("c", CultureInfo.InvariantCulture),
            XLDataType.Error => value.GetError().ToString(),
            _ => value.ToString(CultureInfo.InvariantCulture),
        };
    }

    /// <summary>Whole numbers (barcodes typed as numbers) without exponent; others as exact decimals.</summary>
    private static string Number(double number)
    {
        if (Math.Abs(number) < 1e15 && Math.Truncate(number) == number)
        {
            return number.ToString("0", CultureInfo.InvariantCulture);
        }

        try
        {
            return ((decimal)number).ToString(CultureInfo.InvariantCulture);
        }
        catch (OverflowException)
        {
            return number.ToString("R", CultureInfo.InvariantCulture);
        }
    }

    /// <summary>RFC 4180: quoted fields, doubled quotes, line breaks inside quotes; ',' or ';' (European Excel) as the delimiter.</summary>
    private static List<string?[]> ReadCsv(MemoryStream buffer, int maxRows)
    {
        using var reader = new StreamReader(buffer, new UTF8Encoding(false), detectEncodingFromByteOrderMarks: true, leaveOpen: true);
        var text = reader.ReadToEnd();
        var lineEnd = text.AsSpan().IndexOfAny('\r', '\n');
        var firstLine = lineEnd >= 0 ? text.AsSpan(0, lineEnd) : text.AsSpan();
        var delimiter = firstLine.Contains(';') && !firstLine.Contains(',') ? ';' : ',';

        var rows = new List<string?[]>();
        var fields = new List<string?>();
        var field = new StringBuilder();
        var inQuotes = false;
        var maxLines = maxRows + 1_000;

        void EndField()
        {
            fields.Add(field.Length == 0 ? null : field.ToString());
            field.Clear();
        }

        void EndRow()
        {
            EndField();
            if (fields.Count > MaxColumns)
            {
                fields.RemoveRange(MaxColumns, fields.Count - MaxColumns);
            }

            rows.Add([.. fields]);
            fields.Clear();
        }

        for (var i = 0; i < text.Length && rows.Count <= maxLines; i++)
        {
            var c = text[i];
            if (inQuotes)
            {
                if (c == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"')
                    {
                        field.Append('"');
                        i++;
                    }
                    else
                    {
                        inQuotes = false;
                    }
                }
                else
                {
                    field.Append(c);
                }
            }
            else if (c == '"')
            {
                inQuotes = true;
            }
            else if (c == delimiter)
            {
                EndField();
            }
            else if (c is '\r' or '\n')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n')
                {
                    i++;
                }

                EndRow();
            }
            else
            {
                field.Append(c);
            }
        }

        if (inQuotes)
        {
            throw ValidationFailedException.ForField("file", "The CSV file has an unclosed quote.");
        }

        if (field.Length > 0 || fields.Count > 0)
        {
            EndRow();
        }

        return rows;
    }
}

/// <summary>Import templates: a bold, frozen header row with a note on every column and example rows.</summary>
public sealed class SpreadsheetWriter : ISpreadsheetWriter
{
    public byte[] Write(string sheetName, IReadOnlyList<(string Header, string Note)> columns, IReadOnlyList<IReadOnlyList<object?>> exampleRows)
    {
        using var workbook = new XLWorkbook();
        var sheet = workbook.Worksheets.Add(sheetName);
        for (var index = 0; index < columns.Count; index++)
        {
            var (header, note) = columns[index];
            var column = sheet.Column(index + 1);
            column.Style.NumberFormat.Format = "@"; // text: barcodes and SKUs keep their leading zeros
            column.Width = Math.Clamp(header.Length + 4, 12, 40);

            var cell = sheet.Cell(1, index + 1);
            cell.Value = header;
            cell.Style.Font.Bold = true;
            cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#E8EEF7");
            cell.CreateComment().AddText(note);
        }

        for (var row = 0; row < exampleRows.Count; row++)
        {
            for (var index = 0; index < exampleRows[row].Count && index < columns.Count; index++)
            {
                sheet.Cell(row + 2, index + 1).Value = Convert.ToString(exampleRows[row][index], CultureInfo.InvariantCulture) ?? string.Empty;
            }
        }

        sheet.SheetView.FreezeRows(1);

        var help = workbook.Worksheets.Add("Columns");
        help.Cell(1, 1).Value = "Column";
        help.Cell(1, 2).Value = "How to fill it";
        help.Row(1).Style.Font.Bold = true;
        for (var index = 0; index < columns.Count; index++)
        {
            help.Cell(index + 2, 1).Value = columns[index].Header;
            help.Cell(index + 2, 2).Value = columns[index].Note;
        }

        help.Column(1).Width = 20;
        help.Column(2).Width = 100;

        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        return stream.ToArray();
    }
}
