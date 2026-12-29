using System.Globalization;
using System.Text;
using MediCore.Domain.Email;

namespace MediCore.Application.Features.Email;

/// <summary>A table to put in the message: the invoice's lines, the report's rows, the ledger.</summary>
public sealed record EmailLines(IReadOnlyList<string> Headers, IReadOnlyList<IReadOnlyList<string>> Rows, IReadOnlyList<string>? Totals = null)
{
    /// <summary>Columns whose values are figures, so they are set to the right.</summary>
    public IReadOnlySet<int> NumberColumns { get; init; } = new HashSet<int>();

    public static readonly EmailLines None = new([], []);
}

/// <summary>A headline figure beside the message: "Still owed — Rs 4,500.00".</summary>
public sealed record EmailFigure(string Label, string Value);

/// <summary>Everything a template needs filling in with.</summary>
public sealed record EmailContent
{
    public IReadOnlyDictionary<string, string> Fields { get; init; } = new Dictionary<string, string>(StringComparer.Ordinal);

    public EmailLines Lines { get; init; } = EmailLines.None;

    public IReadOnlyList<EmailFigure> Figures { get; init; } = [];

    /// <summary>Said under everything, however the template was designed: the clinic's own footer.</summary>
    public string? Footer { get; init; }
}

/// <summary>
/// Blocks into an email (docs/33 §3).
///
/// <para>
/// Email clients are twenty years behind browsers: Outlook still lays messages out with Word. So
/// this renders tables, inline styles and fixed widths — no flexbox, no stylesheet, no classes —
/// which is ugly to read and the only thing that arrives looking the same everywhere. The plain-text
/// part is written from the same blocks, because a message with no text part lands in more spam
/// folders than one with.
/// </para>
///
/// <para>
/// Everything a person typed is escaped on the way in. A merge field that nothing fills becomes
/// nothing, never <c>{{customer.name}}</c> in somebody's inbox.
/// </para>
/// </summary>
public static class EmailRenderer
{
    public static (string Subject, string Html, string Text) Render(EmailTemplateBody template, EmailContent content)
    {
        var style = template.Style;
        var subject = Fill(template.Subject, content.Fields);
        var blocks = template.Blocks.Count > 0 ? template.Blocks : Plain(content);

        var html = new StringBuilder();
        html.Append(CultureInfo.InvariantCulture,
            $"""
             <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{Escape(subject)}</title></head>
             <body style="margin:0;padding:0;background:{Hex(style.Background)};">
             <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{Hex(style.Background)};padding:24px 12px;">
             <tr><td align="center">
             <table role="presentation" width="{style.Width}" cellpadding="0" cellspacing="0" style="width:100%;max-width:{style.Width}px;background:{Hex(style.Paper)};border-radius:8px;overflow:hidden;font-family:{Escape(style.Font)};color:{Hex(style.Ink)};">
             """);

        foreach (var block in blocks)
        {
            html.Append(Html(block, style, content));
        }

        if (content.Footer is { Length: > 0 } footer)
        {
            html.Append(CultureInfo.InvariantCulture,
                $"""<tr><td style="padding:16px 24px 24px;font-size:12px;line-height:1.5;color:#8a8f98;">{Escape(footer)}</td></tr>""");
        }

        html.Append("</table></td></tr></table></body></html>");
        return (subject, html.ToString(), Text(blocks, content));
    }

    /* ── One block ───────────────────────────────────────────────────────── */

    private static string Html(EmailBlock block, EmailTemplateStyle style, EmailContent content)
    {
        var align = Align(block.Align);
        return block.Kind switch
        {
            EmailBlockKinds.Heading => $"""
                <tr><td style="padding:24px 24px 8px;text-align:{align};font-size:{Heading(block.Size)}px;font-weight:700;line-height:1.3;">{Escape(Fill(block.Text, content.Fields))}</td></tr>
                """,

            EmailBlockKinds.Text => $"""
                <tr><td style="padding:8px 24px;text-align:{align};font-size:{(block.Quiet ? 12 : 14)}px;line-height:1.6;color:{Hex(block.Quiet ? "#8a8f98" : block.Colour ?? style.Ink)};">{Paragraphs(Fill(block.Text, content.Fields))}</td></tr>
                """,

            EmailBlockKinds.Image when !string.IsNullOrWhiteSpace(block.Url) => $"""
                <tr><td style="padding:16px 24px;text-align:{align};"><img src="{Escape(block.Url)}" alt="{Escape(block.Alt ?? string.Empty)}" style="max-width:100%;height:auto;border:0;display:inline-block;"></td></tr>
                """,

            EmailBlockKinds.Button when !string.IsNullOrWhiteSpace(block.Url) => $"""
                <tr><td style="padding:16px 24px;text-align:{align};"><table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-table;"><tr><td style="background:{Hex(block.Colour ?? style.Accent)};border-radius:6px;"><a href="{Escape(block.Url)}" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">{Escape(Fill(block.Text, content.Fields))}</a></td></tr></table></td></tr>
                """,

            EmailBlockKinds.Divider => """
                <tr><td style="padding:8px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #e6e8eb;font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
                """,

            EmailBlockKinds.Spacer => $"""
                <tr><td style="font-size:0;line-height:0;height:{Math.Clamp(block.Size ?? 16, 4, 80)}px;">&nbsp;</td></tr>
                """,

            EmailBlockKinds.Figures => Figures(content),
            EmailBlockKinds.Lines => Lines(content.Lines),
            _ => string.Empty,
        };
    }

    private static string Figures(EmailContent content)
    {
        if (content.Figures.Count == 0)
        {
            return string.Empty;
        }

        var cells = new StringBuilder();
        foreach (var figure in content.Figures)
        {
            cells.Append(CultureInfo.InvariantCulture,
                $"""
                 <td style="padding:0 16px 0 0;"><div style="font-size:12px;color:#8a8f98;">{Escape(figure.Label)}</div><div style="font-size:20px;font-weight:700;">{Escape(figure.Value)}</div></td>
                 """);
        }

        return $"""<tr><td style="padding:8px 24px 16px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>{cells}</tr></table></td></tr>""";
    }

    private static string Lines(EmailLines lines)
    {
        if (lines.Headers.Count == 0)
        {
            return string.Empty;
        }

        var table = new StringBuilder();
        table.Append("""<tr><td style="padding:8px 24px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-collapse:collapse;"><tr>""");
        for (var index = 0; index < lines.Headers.Count; index++)
        {
            table.Append(CultureInfo.InvariantCulture,
                $"""<th style="padding:6px 8px;text-align:{(lines.NumberColumns.Contains(index) ? "right" : "left")};border-bottom:1px solid #e6e8eb;font-size:12px;color:#8a8f98;font-weight:600;">{Escape(lines.Headers[index])}</th>""");
        }

        table.Append("</tr>");
        foreach (var row in lines.Rows)
        {
            table.Append("<tr>");
            for (var index = 0; index < row.Count; index++)
            {
                table.Append(CultureInfo.InvariantCulture,
                    $"""<td style="padding:6px 8px;text-align:{(lines.NumberColumns.Contains(index) ? "right" : "left")};border-bottom:1px solid #f2f3f5;">{Escape(row[index])}</td>""");
            }

            table.Append("</tr>");
        }

        if (lines.Totals is { Count: > 0 } totals)
        {
            table.Append("<tr>");
            for (var index = 0; index < totals.Count; index++)
            {
                table.Append(CultureInfo.InvariantCulture,
                    $"""<td style="padding:8px;text-align:{(lines.NumberColumns.Contains(index) ? "right" : "left")};border-top:2px solid #e6e8eb;font-weight:700;">{Escape(totals[index])}</td>""");
            }

            table.Append("</tr>");
        }

        table.Append("</table></td></tr>");
        return table.ToString();
    }

    /* ── The plain-text part ─────────────────────────────────────────────── */

    private static string Text(IReadOnlyList<EmailBlock> blocks, EmailContent content)
    {
        var text = new StringBuilder();
        foreach (var block in blocks)
        {
            switch (block.Kind)
            {
                case EmailBlockKinds.Heading:
                case EmailBlockKinds.Text:
                    text.AppendLine(Fill(block.Text, content.Fields)).AppendLine();
                    break;
                case EmailBlockKinds.Button when !string.IsNullOrWhiteSpace(block.Url):
                    text.AppendLine(CultureInfo.InvariantCulture, $"{Fill(block.Text, content.Fields)}: {block.Url}").AppendLine();
                    break;
                case EmailBlockKinds.Figures:
                    foreach (var figure in content.Figures)
                    {
                        text.AppendLine(CultureInfo.InvariantCulture, $"{figure.Label}: {figure.Value}");
                    }

                    text.AppendLine();
                    break;
                case EmailBlockKinds.Lines when content.Lines.Headers.Count > 0:
                    text.AppendLine(string.Join(" | ", content.Lines.Headers));
                    foreach (var row in content.Lines.Rows)
                    {
                        text.AppendLine(string.Join(" | ", row));
                    }

                    if (content.Lines.Totals is { Count: > 0 } totals)
                    {
                        text.AppendLine(string.Join(" | ", totals));
                    }

                    text.AppendLine();
                    break;
                default:
                    break;
            }
        }

        if (content.Footer is { Length: > 0 } footer)
        {
            text.AppendLine(footer);
        }

        return text.ToString().TrimEnd() + Environment.NewLine;
    }

    /* ── When a clinic has designed nothing ────────────────────────────────── */

    /// <summary>
    /// The layout every kind falls back to, so email works on the day a clinic switches its mailbox on
    /// and a template that was deleted does not stop the post.
    /// </summary>
    public static IReadOnlyList<EmailBlock> Plain(EmailContent content) =>
    [
        new EmailBlock { Kind = EmailBlockKinds.Heading, Text = "{{clinic.name}}", Size = 2 },
        new EmailBlock { Kind = EmailBlockKinds.Figures },
        new EmailBlock { Kind = EmailBlockKinds.Lines },
    ];

    /* ── The small print ─────────────────────────────────────────────────── */

    /// <summary>A name nothing fills becomes nothing: never <c>{{customer.name}}</c> in an inbox.</summary>
    public static string Fill(string? text, IReadOnlyDictionary<string, string> fields)
    {
        if (string.IsNullOrEmpty(text) || !text.Contains("{{", StringComparison.Ordinal))
        {
            return text ?? string.Empty;
        }

        var filled = new StringBuilder(text.Length);
        var at = 0;
        while (at < text.Length)
        {
            var open = text.IndexOf("{{", at, StringComparison.Ordinal);
            if (open < 0)
            {
                filled.Append(text, at, text.Length - at);
                break;
            }

            var close = text.IndexOf("}}", open, StringComparison.Ordinal);
            if (close < 0)
            {
                filled.Append(text, at, text.Length - at);
                break;
            }

            filled.Append(text, at, open - at);
            var name = text[(open + 2)..close].Trim();
            filled.Append(fields.TryGetValue(name, out var value) ? value : string.Empty);
            at = close + 2;
        }

        return filled.ToString();
    }

    /// <summary>The merge fields a template uses, so they can be checked against what it may say.</summary>
    public static IReadOnlyList<string> FieldsUsed(EmailTemplateBody template)
    {
        var names = new List<string>();
        foreach (var text in template.Blocks.Select(block => block.Text).Prepend(template.Subject))
        {
            if (string.IsNullOrEmpty(text))
            {
                continue;
            }

            var at = 0;
            while (text.IndexOf("{{", at, StringComparison.Ordinal) is var open && open >= 0)
            {
                var close = text.IndexOf("}}", open, StringComparison.Ordinal);
                if (close < 0)
                {
                    break;
                }

                var name = text[(open + 2)..close].Trim();
                if (name.Length > 0 && !names.Contains(name, StringComparer.Ordinal))
                {
                    names.Add(name);
                }

                at = close + 2;
            }
        }

        return names;
    }

    private static int Heading(int? size) => size switch { 1 => 24, 3 => 16, _ => 19 };

    private static string Align(string? align) => align switch { "center" => "center", "right" => "right", _ => "left" };

    /// <summary>A colour a template may carry: six or three hex digits, or nothing.</summary>
    private static string Hex(string? colour) =>
        colour is { Length: > 0 } value
        && (value.Length is 4 or 7)
        && value[0] == '#'
        && value[1..].All(Uri.IsHexDigit)
            ? value
            : "#1a1b21";

    private static string Paragraphs(string text) =>
        string.Join("<br>", text.Split('\n').Select(line => Escape(line.TrimEnd('\r'))));

    private static string Escape(string value) => value
        .Replace("&", "&amp;", StringComparison.Ordinal)
        .Replace("<", "&lt;", StringComparison.Ordinal)
        .Replace(">", "&gt;", StringComparison.Ordinal)
        .Replace("\"", "&quot;", StringComparison.Ordinal);
}
