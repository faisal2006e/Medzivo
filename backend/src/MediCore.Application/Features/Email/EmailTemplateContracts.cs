using MediCore.Domain.Email;

namespace MediCore.Application.Features.Email;

/// <summary>
/// What a clinic's email is built out of (docs/33 §1).
///
/// <para>
/// A template is a list of <b>blocks</b> — a heading, a paragraph, a picture, a button, the document's
/// own lines — and a few choices about how the whole thing looks. It is not HTML somebody typed:
/// every block is a shape declared here, and the renderer turns it into the table-and-inline-style
/// HTML that email clients from 2003 still insist on. Nothing a person writes reaches an inbox as
/// markup, which is also why a template cannot carry a script or a tracking pixel by accident.
/// </para>
/// </summary>
public static class EmailBlockKinds
{
    public const string Heading = "heading";
    public const string Text = "text";
    public const string Image = "image";
    public const string Button = "button";
    public const string Divider = "divider";
    public const string Spacer = "spacer";

    /// <summary>The thing the message is actually about: the report's rows.</summary>
    public const string Lines = "lines";

    /// <summary>The figures that go with it — the totals, the balance.</summary>
    public const string Figures = "figures";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Heading, Text, Image, Button, Divider, Spacer, Lines, Figures,
    };
}

/// <summary>One block. Which fields matter depends on <see cref="Kind"/>; the rest are left out.</summary>
public sealed record EmailBlock
{
    public required string Kind { get; init; }

    /// <summary>Heading, text and button: what it says. Merge fields are written <c>{{report.name}}</c>.</summary>
    public string? Text { get; init; }

    /// <summary>Heading: 1, 2 or 3. Spacer: how many pixels.</summary>
    public int? Size { get; init; }

    /// <summary><c>left</c>, <c>center</c> or <c>right</c>.</summary>
    public string? Align { get; init; }

    /// <summary>Image: where it is. Button: where it goes.</summary>
    public string? Url { get; init; }

    /// <summary>Image: what it is, for somebody who cannot see it or whose client blocks it.</summary>
    public string? Alt { get; init; }

    /// <summary>Button: its colour; text: the colour of the words.</summary>
    public string? Colour { get; init; }

    /// <summary>Text: shown smaller and quieter — a footer, the small print.</summary>
    public bool Quiet { get; init; }
}

/// <summary>How the whole message looks: the paper, the ink and the width of the column.</summary>
public sealed record EmailTemplateStyle
{
    public string Background { get; init; } = "#f4f5f7";

    public string Paper { get; init; } = "#ffffff";

    public string Ink { get; init; } = "#1a1b21";

    public string Accent { get; init; } = "#2563eb";

    /// <summary>600 is what every email client has agreed on for twenty years.</summary>
    public int Width { get; init; } = 600;

    public string Font { get; init; } = "Arial, Helvetica, sans-serif";
}

/// <summary>A whole template: what the subject says, and what is in the message.</summary>
public sealed record EmailTemplateBody
{
    public string Subject { get; init; } = string.Empty;

    public IReadOnlyList<EmailBlock> Blocks { get; init; } = [];

    public EmailTemplateStyle Style { get; init; } = new();
}

/// <summary>One name a template may use, and what it means.</summary>
public sealed record MergeField(string Name, string Label, string Example);

/// <summary>
/// What each kind of message can say (docs/33 §2).
///
/// <para>
/// Declared here, in code, exactly as a report source declares its fields — so the designer can
/// offer them, the checker can refuse a name nobody provides, and a template
/// cannot quietly ask for something its message does not have.
/// </para>
/// </summary>
public static class MergeFields
{
    /// <summary>Every kind of message knows these.</summary>
    public static readonly IReadOnlyList<MergeField> Clinic =
    [
        new("clinic.name", "Clinic name", "Greenfield Clinic"),
        new("clinic.address", "Clinic address", "12 High Street"),
        new("clinic.phone", "Clinic phone", "0300 1234567"),
        new("clinic.email", "Clinic email", "hello@greenfield.example"),
        new("today", "Today's date", "07/10/2026"),
    ];

    private static readonly IReadOnlyList<MergeField> Report =
    [
        new("report.name", "Report name", "Consultations by day"),
        new("report.period", "What it covers", "1 to 7 October 2026"),
        new("report.rows", "How many rows", "14"),
        new("schedule.name", "Schedule name", "Daily activity"),
    ];

    /// <summary>The names a template of this kind may use.</summary>
    public static IReadOnlyList<MergeField> For(EmailTemplateKind kind) => kind != EmailTemplateKind.Report ? Clinic :
    [
        .. Clinic,
        .. Report,
    ];

    /// <summary>Whether this kind has lines of its own to put in a table.</summary>
    public static bool HasLines(EmailTemplateKind kind) => true;
}
