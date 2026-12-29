using System.Globalization;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Email;
using MediCore.Domain.Settings;

namespace MediCore.Application.Features.Reports.Schedules;

/// <summary>
/// A report as something that arrives in an inbox (docs/32 §6).
///
/// <para>
/// The rows are written <b>into the message</b>, not only attached: a clinic manager reading it on a
/// phone at the end of the day should see the figures without opening anything. The attachment is
/// for the accountant who wants to add it up, which is why its numbers are plain — a spreadsheet
/// adds up <c>1234.50</c> and cannot add up "Rs 1,234.50".
/// </para>
///
/// <para>
/// Only the first rows go in the message, however many the file has; a mail client that is handed a
/// thousand-row table makes a poor job of it, and the file is right there.
/// </para>
/// </summary>
public static class ReportPost
{
    /// <summary>Rows written into the message itself.</summary>
    public const int RowsInTheMessage = 50;

    public static EmailMessage Build(string scheduleName, ReportResultDto result, bool attachFile)
    {
        var columns = result.Columns.Where(column => !column.Hidden).ToList();
        var subject = $"{result.Report.Name} — {When(result)}";
        var attachments = attachFile
            ? new[] { new EmailAttachment(FileName(result), Csv(columns, result), "text/csv") }
            : null;

        return new EmailMessage(string.Empty, subject, Html(scheduleName, columns, result), Text(scheduleName, columns, result), attachments);
    }

    /// <summary>The same message to one more person, who learns nothing about the others.</summary>
    public static EmailMessage To(this EmailMessage message, string recipient) => message with { To = recipient };

    /// <summary>
    /// The same message to everybody at once: the To line a list they can all see and reply to, CC
    /// in the open beside it, BCC added by the mail server and written nowhere.
    /// </summary>
    public static EmailMessage ToEverybody(
        this EmailMessage message,
        IReadOnlyList<string> to,
        IReadOnlyList<string> cc,
        IReadOnlyList<string> bcc) => message with
    {
        To = string.Join(", ", to),
        Cc = cc.Count > 0 ? cc : null,
        Bcc = bcc.Count > 0 ? bcc : null,
    };

    /// <summary>Marked as a test, so that nobody files it as the real evening's figures.</summary>
    public static EmailMessage AsTest(this EmailMessage message) =>
        message with { Subject = $"[Test] {message.Subject}" };

    /// <summary>
    /// The same report, as something a designed template can be filled in with (docs/33): the names
    /// a report message knows, its rows as a table, and its headline figures.
    /// </summary>
    public static EmailContent Content(string scheduleName, ReportResultDto result, BusinessSettings business)
    {
        var columns = result.Columns.Where(column => !column.Hidden).ToList();
        var numbers = columns
            .Select((column, index) => (column, index))
            .Where(pair => pair.column.Type is ReportColumnTypes.Money or ReportColumnTypes.Number
                or ReportColumnTypes.Quantity or ReportColumnTypes.Percent)
            .Select(pair => pair.index)
            .ToHashSet();

        var totals = columns.Any(column => column.Total && result.Totals.ContainsKey(column.Key))
            ? columns.Select(column => column.Total ? Plain(result.Totals.GetValueOrDefault(column.Key)) : string.Empty).ToList()
            : null;

        return new EmailContent
        {
            Fields = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["clinic.name"] = business.Name,
                ["clinic.address"] = business.Address ?? string.Empty,
                ["clinic.phone"] = business.Phone ?? string.Empty,
                ["clinic.email"] = business.Email ?? string.Empty,
                ["today"] = result.GeneratedAt.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                ["report.name"] = result.Report.Name,
                ["report.period"] = When(result),
                ["report.rows"] = result.TotalRows.ToString(CultureInfo.InvariantCulture),
                ["schedule.name"] = scheduleName,
            },
            Lines = new EmailLines(
                [.. columns.Select(column => column.Label)],
                [
                    .. result.Rows.Take(RowsInTheMessage)
                        .Select(row => (IReadOnlyList<string>)[.. columns.Select(column => Plain(row.GetValueOrDefault(column.Key)))]),
                ],
                totals)
            {
                NumberColumns = numbers,
            },
            Figures = [.. result.Summary.Select(figure => new EmailFigure(figure.Label, Plain(figure.Value)))],
            Footer = result.Rows.Count > RowsInTheMessage
                ? $"The first {RowsInTheMessage} of {result.TotalRows} rows. The rest are in the file. Sent by the schedule “{scheduleName}”."
                : $"Sent by the schedule “{scheduleName}”.",
        };
    }

    /* ── What it says ────────────────────────────────────────────────────── */

    private static string When(ReportResultDto result)
    {
        var from = result.Arguments.GetValueOrDefault("from");
        var to = result.Arguments.GetValueOrDefault("to");
        return (from, to) switch
        {
            (null, null) => result.GeneratedAt.ToString("d MMM yyyy", CultureInfo.InvariantCulture),
            ({ } one, null) => one,
            (null, { } one) => one,
            var (start, end) when start == end => start!,
            var (start, end) => $"{start} to {end}",
        };
    }

    private static string FileName(ReportResultDto result)
    {
        var name = new string([.. result.Report.Name.Select(c => char.IsLetterOrDigit(c) ? c : '-')]);
        return $"{name}-{result.GeneratedAt:yyyy-MM-dd}.csv";
    }

    private static string Html(string scheduleName, IReadOnlyList<ReportColumn> columns, ReportResultDto result)
    {
        var html = new StringBuilder();
        html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 4px\"><strong>{Escape(result.Report.Name)}</strong></p>");
        html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 16px;color:#555\">{Escape(When(result))}</p>");

        foreach (var figure in result.Summary)
        {
            html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 6px\">{Escape(figure.Label)}: <strong>{Escape(Plain(figure.Value))}</strong></p>");
        }

        if (result.Rows.Count == 0)
        {
            html.Append("<p style=\"margin:16px 0 0\">Nothing to report for this period.</p>");
            return html.ToString();
        }

        html.Append("<table cellspacing=\"0\" cellpadding=\"6\" style=\"border-collapse:collapse;font-size:13px;margin-top:12px\"><thead><tr>");
        foreach (var column in columns)
        {
            html.Append(CultureInfo.InvariantCulture, $"<th style=\"border-bottom:1px solid #ddd;text-align:{Align(column)}\">{Escape(column.Label)}</th>");
        }

        html.Append("</tr></thead><tbody>");
        foreach (var row in result.Rows.Take(RowsInTheMessage))
        {
            html.Append("<tr>");
            foreach (var column in columns)
            {
                html.Append(CultureInfo.InvariantCulture, $"<td style=\"border-bottom:1px solid #f0f0f0;text-align:{Align(column)}\">{Escape(Plain(row.GetValueOrDefault(column.Key)))}</td>");
            }

            html.Append("</tr>");
        }

        html.Append("</tbody>");
        if (columns.Any(column => column.Total && result.Totals.ContainsKey(column.Key)))
        {
            html.Append("<tfoot><tr>");
            foreach (var column in columns)
            {
                var value = column.Total ? Plain(result.Totals.GetValueOrDefault(column.Key)) : string.Empty;
                html.Append(CultureInfo.InvariantCulture, $"<td style=\"border-top:2px solid #ddd;font-weight:600;text-align:{Align(column)}\">{Escape(value)}</td>");
            }

            html.Append("</tr></tfoot>");
        }

        html.Append("</table>");
        if (result.Rows.Count > RowsInTheMessage)
        {
            html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:12px 0 0;color:#555\">The first {RowsInTheMessage} of {result.TotalRows} rows. The rest are in the file.</p>");
        }

        html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:20px 0 0;color:#888;font-size:12px\">Sent by the schedule “{Escape(scheduleName)}”.</p>");
        return html.ToString();
    }

    private static string Text(string scheduleName, IReadOnlyList<ReportColumn> columns, ReportResultDto result)
    {
        var text = new StringBuilder();
        text.AppendLine(result.Report.Name).AppendLine(When(result)).AppendLine();
        foreach (var figure in result.Summary)
        {
            text.AppendLine(CultureInfo.InvariantCulture, $"{figure.Label}: {Plain(figure.Value)}");
        }

        if (result.Rows.Count == 0)
        {
            text.AppendLine().AppendLine("Nothing to report for this period.");
        }
        else
        {
            text.AppendLine().AppendLine(string.Join(" | ", columns.Select(column => column.Label)));
            foreach (var row in result.Rows.Take(RowsInTheMessage))
            {
                text.AppendLine(string.Join(" | ", columns.Select(column => Plain(row.GetValueOrDefault(column.Key)))));
            }

            if (result.Rows.Count > RowsInTheMessage)
            {
                text.AppendLine(CultureInfo.InvariantCulture, $"The first {RowsInTheMessage} of {result.TotalRows} rows. The rest are in the file.");
            }
        }

        text.AppendLine().AppendLine(CultureInfo.InvariantCulture, $"Sent by the schedule \"{scheduleName}\".");
        return text.ToString();
    }

    /* ── The file ────────────────────────────────────────────────────────── */

    /// <summary>Every row, as a spreadsheet opens it: a byte-order mark, so Excel reads the accents.</summary>
    private static byte[] Csv(IReadOnlyList<ReportColumn> columns, ReportResultDto result)
    {
        var csv = new StringBuilder();
        csv.AppendLine(string.Join(",", columns.Select(column => Quote(column.Label))));
        foreach (var row in result.Rows)
        {
            csv.AppendLine(string.Join(",", columns.Select(column => Quote(Plain(row.GetValueOrDefault(column.Key))))));
        }

        if (columns.Any(column => column.Total && result.Totals.ContainsKey(column.Key)))
        {
            csv.AppendLine(string.Join(",", columns.Select(column => Quote(column.Total ? Plain(result.Totals.GetValueOrDefault(column.Key)) : string.Empty))));
        }

        return [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(csv.ToString())];
    }

    private static string Quote(string value) =>
        value.Length == 0 ? string.Empty : $"\"{value.Replace("\"", "\"\"", StringComparison.Ordinal)}\"";

    /* ── Values ──────────────────────────────────────────────────────────── */

    /// <summary>What a cell holds, as the report answered it: money and quantities are plain figures.</summary>
    private static string Plain(object? value) => value switch
    {
        null => string.Empty,
        bool flag => flag ? "yes" : "no",
        DateTime when value is DateTime at => at.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
        DateOnly day => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        IFormattable number => number.ToString(null, CultureInfo.InvariantCulture),
        _ => value.ToString() ?? string.Empty,
    };

    private static string Align(ReportColumn column) => column.Type is ReportColumnTypes.Money
        or ReportColumnTypes.Number or ReportColumnTypes.Quantity or ReportColumnTypes.Percent
        ? "right"
        : "left";

    private static string Escape(string value) => value
        .Replace("&", "&amp;", StringComparison.Ordinal)
        .Replace("<", "&lt;", StringComparison.Ordinal)
        .Replace(">", "&gt;", StringComparison.Ordinal);
}
