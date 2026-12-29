using MediCore.Application.Common.Abstractions;

namespace MediCore.Application.Common.Reports;

/// <summary>
/// A report (docs/16 §1; the NSS report module, ADR-042): ONE definition — what it is called,
/// what it asks for, who may run it and how it answers. One endpoint runs any of them and one
/// viewer draws any of them, so a new report touches no controller and no screen.
/// </summary>
public interface IReport
{
    ReportDescriptor Descriptor { get; }

    /// <summary>
    /// Answers a validated run. Rows stop at <see cref="ReportRun.MaxRows"/> + 1 IN THE QUERY
    /// (the service shows the first <c>MaxRows</c> and says how many there were), while the
    /// figures and column totals are worked out over the whole result, never the rows shown.
    /// </summary>
    Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default);
}

/// <summary>The catalogue card, and the questions the Run dialog asks.</summary>
public sealed record ReportDescriptor
{
    public required string Id { get; init; }

    public required string Name { get; init; }

    /// <summary><see cref="ReportCategories"/>.</summary>
    public required string Category { get; init; }

    public required string Description { get; init; }

    /// <summary>The icon the catalogue card shows (the SPA's icon names).</summary>
    public required string Icon { get; init; }

    /// <summary>Every one of these is required: <c>Report.Patients</c>, <c>Report.Clinical</c>, ….</summary>
    public required IReadOnlyList<string> Permissions { get; init; }

    public IReadOnlyList<ReportParameter> Parameters { get; init; } = [];

    /// <summary>Words the catalogue search matches that are not in the name.</summary>
    public IReadOnlyList<string> Keywords { get; init; } = [];

    public bool AvailableTo(RolePermissionSet permissions) => Permissions.All(permissions.Has);
}

/// <summary>
/// One question a report asks. The kind decides the control and how the answer is checked
/// (<see cref="ReportParameterKinds"/>); <see cref="Default"/> is what the dialog starts with
/// and what the server assumes when nothing is sent (<c>month</c> for a date range, …).
/// </summary>
public sealed record ReportParameter(string Kind, bool Required = false, string? Default = null);

public static class ReportCategories
{
    public const string Patients = "patients";
    public const string Clinical = "clinical";
    public const string Laboratory = "laboratory";

    public static readonly IReadOnlyList<string> All = [Patients, Clinical, Laboratory];
}

/// <summary>How a column is drawn: the viewer's renderers and the exports' number formats.</summary>
public static class ReportColumnTypes
{
    public const string Text = "text";

    /// <summary>An identifier — a record number — in mono.</summary>
    public const string Code = "code";

    /// <summary>A whole count.</summary>
    public const string Number = "number";

    /// <summary>A measure, up to three places.</summary>
    public const string Quantity = "quantity";

    public const string Money = "money";

    /// <summary>A percentage already × 100 (23.5).</summary>
    public const string Percent = "percent";

    public const string Date = "date";

    /// <summary>A calendar month, as <c>yyyy-MM</c>.</summary>
    public const string Month = "month";

    public const string DateTime = "datetime";

    /// <summary>A value of a <see cref="ReportColumn.Vocabulary"/>, drawn as its label and badge.</summary>
    public const string Status = "status";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Text, Code, Number, Quantity, Money, Percent, Date, Month, DateTime, Status,
    };
}

/// <summary>The closed sets a status column's values come from; the viewer has a label and a badge tone for each value.</summary>
public static class ReportVocabularies
{
    public const string Gender = "gender";
    public const string AppointmentStatus = "appointmentStatus";
    public const string EncounterStatus = "encounterStatus";
    public const string FollowUpStatus = "followUpStatus";
    public const string LabOrderStatus = "labOrderStatus";

    /// <summary><c>low</c> or <c>high</c>: outside the reference range.</summary>
    public const string LabFlag = "labFlag";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Gender, AppointmentStatus, EncounterStatus, FollowUpStatus, LabOrderStatus, LabFlag,
    };
}

/// <summary>
/// One column. A column that names <see cref="Requires"/> is removed — header and values — for a
/// caller without that permission.
/// <see cref="Total"/> puts the column's total, over the whole result, in the footer.
/// <see cref="Hidden"/> travels with the rows but is neither shown nor exported: how a row is
/// drawn (a subtotal) or the key its label translates by.
/// </summary>
public sealed record ReportColumn(
    string Key,
    string Label,
    string Type = ReportColumnTypes.Text,
    bool Total = false,
    string? Requires = null,
    string? Vocabulary = null,
    bool Hidden = false);

/// <summary>A headline figure — "128 consultations" — as a value and how to write it (a column type).</summary>
public sealed record ReportFigure(
    string Key,
    string Label,
    object? Value,
    string Type = ReportColumnTypes.Number,
    string? Tone = null,
    string? Requires = null);

/// <summary>
/// A validated run: the arguments, typed, plus what the server knows and the client is not
/// trusted with — the business's today and time zone, and what the caller may see.
/// </summary>
public sealed record ReportRun
{
    public required DateOnly Today { get; init; }

    public required TimeZoneInfo Zone { get; init; }

    public required RolePermissionSet Permissions { get; init; }

    /// <summary>Rows beyond this are cut — but a query reads one more, so the cut is known.</summary>
    public required int MaxRows { get; init; }

    /// <summary>Regional.CurrencyDecimals: what a computed amount (quantity × cost) is rounded to, line by line.</summary>
    public int CurrencyDecimals { get; init; } = 2;

    public DateOnly? From { get; init; }

    public DateOnly? To { get; init; }

    public DateOnly? On { get; init; }

    /// <summary>The first day of the chosen month.</summary>
    public DateOnly? Month { get; init; }

    public int? BranchId { get; init; }

    public int? DoctorId { get; init; }

    public int? PatientId { get; init; }

    public bool Can(string permission) => Permissions.Has(permission);

    /// <summary>The first UTC instant of <see cref="From"/> in the business's time zone (no start: the beginning).</summary>
    public DateTime FromUtc() => From is { } from ? Grid.BusinessTime.DayStartUtc(from, Zone) : DateTime.MinValue;

    /// <summary>The first UTC instant after <see cref="To"/> — the range is <c>[FromUtc, ToUtcExclusive)</c>.</summary>
    public DateTime ToUtcExclusive() => To is { } to ? Grid.BusinessTime.DayStartUtc(to.AddDays(1), Zone) : DateTime.MaxValue;
}

/// <summary>What a report answers with. The viewer needs nothing else to draw it.</summary>
public sealed record ReportData
{
    public required IReadOnlyList<ReportColumn> Columns { get; init; }

    /// <summary>At most <see cref="ReportRun.MaxRows"/> + 1 rows, keyed by column key.</summary>
    public required IReadOnlyList<IReadOnlyDictionary<string, object?>> Rows { get; init; }

    /// <summary>How many rows the whole result has, when more were found than were read (else the rows' count).</summary>
    public int? TotalRows { get; init; }

    /// <summary>The figures across the top, over the whole result.</summary>
    public IReadOnlyList<ReportFigure> Summary { get; init; } = [];

    /// <summary>Footer totals of the <see cref="ReportColumn.Total"/> columns, over the whole result.</summary>
    public IReadOnlyDictionary<string, object?> Totals { get; init; } = new Dictionary<string, object?>();

    /// <summary>Said under the table.</summary>
    public string? Note { get; init; }

    /// <summary>A picture of the rows, for a report that asked for one (docs/32 §4). The built-in reports do not.</summary>
    public ReportChart? Chart { get; init; }
}

/// <summary>
/// How the viewer draws this report's rows: which column labels the columns or bars, and which
/// columns are measured. The shapes are the two the dashboard already draws in-house.
/// </summary>
public sealed record ReportChart(string Kind, string Label, IReadOnlyList<string> Values);
