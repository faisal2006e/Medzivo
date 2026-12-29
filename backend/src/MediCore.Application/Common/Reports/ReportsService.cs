using System.Globalization;
using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Permissions = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Common.Reports;

public sealed record ReportParameterDto(string Kind, bool Required, string? Default, IReadOnlyList<string> Arguments);

public sealed record ReportDescriptorDto(
    string Id,
    string Name,
    string Category,
    string Description,
    string Icon,
    IReadOnlyList<string> Keywords,
    IReadOnlyList<ReportParameterDto> Parameters);

/// <summary>The reports this caller may run — the rest are absent, not greyed out — and whether they may export.</summary>
public sealed record ReportCatalogDto(IReadOnlyList<ReportDescriptorDto> Reports, bool CanExport);

/// <summary>Whose run it is when nobody is signed in: a schedule's owner (docs/32 §6).</summary>
public sealed record ReportRunAs(RolePermissionSet Permissions, string? UserName);

/// <summary>A run's answer (docs/16 §1): everything the viewer draws, and the arguments as bound (presets resolved).</summary>
public sealed record ReportResultDto(
    ReportDescriptorDto Report,
    IReadOnlyList<ReportColumn> Columns,
    IReadOnlyList<IReadOnlyDictionary<string, object?>> Rows,
    IReadOnlyList<ReportFigure> Summary,
    IReadOnlyDictionary<string, object?> Totals,
    string? Note,
    DateTime GeneratedAt,
    string? GeneratedBy,
    int TotalRows,
    bool Truncated,
    IReadOnlyDictionary<string, string?> Arguments)
{
    /// <summary>A picture of the rows, for a report that asked for one (docs/32 §4).</summary>
    public ReportChart? Chart { get; init; }
}

/// <summary>
/// Reports that are not in the code: the ones a clinic built for itself (docs/32). They are looked up
/// for each request rather than taken from the container, because they are rows in a database that
/// somebody may have changed since this process started.
/// </summary>
public interface IBuiltReports
{
    /// <summary>The built reports this caller may run, for the catalogue.</summary>
    Task<IReadOnlyList<IReport>> AvailableAsync(CancellationToken cancellationToken = default);

    /// <summary>One by its catalogue id, or null when there is no such built report.</summary>
    Task<IReport?> FindAsync(string reportId, CancellationToken cancellationToken = default);
}

public sealed record ReportFavoritesDto(IReadOnlyList<string> ReportIds);

public sealed record SaveReportFavoritesRequest(IReadOnlyList<string> ReportIds);

/// <summary>
/// The report catalogue, and the one way any report is run (the NSS <c>ReportsService</c>, with
/// the defects fixed on port — docs/10 §3). Everything a report must not decide for itself is
/// decided here, once: who may see it, whether each argument is the right shape, what today is
/// for this business, which columns this caller may not read, and how many rows is too many.
/// </summary>
public sealed class ReportsService(
    IEnumerable<IReport> reports,
    IBuiltReports built,
    IAppDbContext db,
    ICurrentPermissions currentPermissions,
    ICurrentUser currentUser,
    IBusinessClock clock,
    ISettingsService settings,
    IAuditWriter audit,
    TimeProvider time)
{
    /// <summary>More than this is a data dump, not a report on screen; the viewer says so when it happens.</summary>
    public const int MaxRows = 10_000;

    /// <summary>An export (Report.Export) may take more — the grids' export cap.</summary>
    public const int MaxExportRows = GridDefinition.DefaultMaxExportRows;

    public const string FavoritesKey = "reports.favorites";
    public const int MaxFavorites = 100;

    private readonly Dictionary<string, IReport> byId = reports.ToDictionary(report => report.Descriptor.Id, StringComparer.Ordinal);

    /* ── The catalogue ───────────────────────────────────────────────────── */

    public async Task<ReportCatalogDto> CatalogAsync(CancellationToken cancellationToken = default)
    {
        var granted = await currentPermissions.GetAsync(cancellationToken);
        var available = byId.Values
            .Concat(await built.AvailableAsync(cancellationToken))
            .Select(report => report.Descriptor)
            .Where(descriptor => descriptor.AvailableTo(granted))
            .OrderBy(descriptor => CategoryOrder(descriptor.Category))
            .ThenBy(descriptor => descriptor.Name, StringComparer.CurrentCulture)
            .Select(Describe)
            .ToList();
        return new ReportCatalogDto(available, granted.Has(Permissions.Report.Export));
    }

    /// <summary>
    /// For the Run dialog's pickers: a list (customers, suppliers, …) is read only by someone who
    /// may run a report that asks for it — the reports are not a way round Customer.View.
    /// </summary>
    public async Task RequireParameterKindAsync(string kind, CancellationToken cancellationToken = default)
    {
        var granted = await currentPermissions.GetAsync(cancellationToken);
        if (!byId.Values.Any(report => report.Descriptor.AvailableTo(granted) && report.Descriptor.Parameters.Any(p => p.Kind == kind)))
        {
            throw new ForbiddenException("None of the reports you may run asks for this list.");
        }
    }

    /* ── Running one ─────────────────────────────────────────────────────── */

    public async Task<ReportResultDto> RunAsync(string reportId, ReportArguments arguments, bool export, CancellationToken cancellationToken = default)
    {
        // A built report is looked up only when the code has none of that name (docs/32 §3).
        if (!byId.TryGetValue(reportId ?? string.Empty, out var report))
        {
            report = await built.FindAsync(reportId ?? string.Empty, cancellationToken);
        }

        return await RunAsync(report, arguments, export, on: null, cancellationToken);
    }

    /// <summary>
    /// A report by its catalogue id, whoever it belongs to — without asking whether this caller may
    /// run it, which <see cref="RunAsync(IReport, ReportArguments, bool, ReportRunAs, CancellationToken)"/>
    /// does. For a schedule, which runs as somebody who is not here (docs/32 §6).
    /// </summary>
    public async Task<IReport?> FindAsync(string reportId, CancellationToken cancellationToken = default) =>
        byId.TryGetValue(reportId, out var report) ? report : await built.FindAsync(reportId, cancellationToken);

    /// <summary>
    /// The one way any report is run, whoever found it: the same arguments, the same row caps, the
    /// same field-level permissions and the same line in the audit log.
    /// </summary>
    /// <param name="on">
    /// Whose run it is when nobody is signed in — a schedule's owner (docs/32 §6). Left out, it is
    /// whoever is making the request.
    /// </param>
    public async Task<ReportResultDto> RunAsync(
        IReport? report,
        ReportArguments arguments,
        bool export,
        ReportRunAs? on = null,
        CancellationToken cancellationToken = default)
    {
        var granted = on?.Permissions ?? await currentPermissions.GetAsync(cancellationToken);

        // Unknown and forbidden answer alike: a 403 would confirm the report exists.
        if (report is null || !report.Descriptor.AvailableTo(granted))
        {
            throw new NotFoundException("There is no such report.");
        }

        // R-4 (docs/10 §3): export is enforced here, not only by a hidden button.
        if (export && !granted.Has(Permissions.Report.Export))
        {
            throw new ForbiddenException(
                $"Exporting a report requires the '{Permissions.Report.Export}' permission.",
                new Dictionary<string, object?> { ["requiredPermissions"] = new[] { Permissions.Report.Export } });
        }

        var regional = await settings.GetAsync<RegionalSettings>(cancellationToken);
        var limit = export ? MaxExportRows : MaxRows;
        var run = new ReportRun
        {
            Today = await clock.TodayAsync(cancellationToken),
            Zone = BusinessTime.Resolve(regional.TimeZone),
            Permissions = granted,
            MaxRows = limit,
            CurrencyDecimals = Math.Clamp(regional.CurrencyDecimals, 0, 4),
        };
        foreach (var parameter in report.Descriptor.Parameters)
        {
            run = ReportParameterKinds.All[parameter.Kind].Bind(run, parameter, arguments);
        }

        arguments.ThrowIfAny();

        var data = await report.RunAsync(run, cancellationToken);

        /*
         * Field-level access, applied to the answer rather than trusted to the query: a column
         * that needs Product.ViewCost is removed — header, values and total — for a caller
         * without it. Rows are PROJECTED onto the allowed columns, not merely stripped: a value
         * no column declares is a value nobody decided this caller may see.
         */
        var columns = data.Columns.Where(column => column.Requires is null || granted.Has(column.Requires)).ToArray();
        var keys = columns.Select(column => column.Key).ToArray();
        var rows = data.Rows.Take(limit)
            .Select(row => (IReadOnlyDictionary<string, object?>)keys.ToDictionary(
                key => key,
                key => row.TryGetValue(key, out var value) ? value : null,
                StringComparer.Ordinal))
            .ToArray();
        var totalled = columns.Where(column => column.Total).Select(column => column.Key).ToHashSet(StringComparer.Ordinal);
        var totals = data.Totals
            .Where(total => totalled.Contains(total.Key))
            .ToDictionary(total => total.Key, total => total.Value, StringComparer.Ordinal);
        var summary = data.Summary.Where(figure => figure.Requires is null || granted.Has(figure.Requires)).ToArray();
        var totalRows = Math.Max(data.TotalRows ?? data.Rows.Count, data.Rows.Count);
        var truncated = data.Rows.Count > limit;
        var note = truncated
            ? $"Showing the first {limit.ToString("N0", CultureInfo.InvariantCulture)} of {totalRows.ToString("N0", CultureInfo.InvariantCulture)} rows. Narrow the choices to see the rest."
            : data.Note;
        var bound = Echo(report.Descriptor, run);

        /*
         * Every run is recorded: a report is the quickest way to take a business's customers,
         * costs and margins out of the building, so "who ran the customer balances last
         * Tuesday" is a question the log must answer. The run itself writes nothing else.
         */
        audit.Log(new AuditEvent(export ? AuditActions.ReportExported : AuditActions.ReportRun, "Reports")
        {
            EntityName = "Report",
            RecordId = report.Descriptor.Id,
            NewValues = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["report"] = report.Descriptor.Id,
                ["arguments"] = bound.Where(pair => pair.Value is not null).ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal),
                ["rows"] = rows.Length,
            },
        });
        await db.SaveChangesAsync(cancellationToken);

        return new ReportResultDto(
            Describe(report.Descriptor),
            columns,
            rows,
            summary,
            totals,
            note,
            time.GetUtcNow().UtcDateTime,
            on?.UserName ?? currentUser.UserName,
            totalRows,
            truncated,
            bound)
        {
            // A chart measuring a column this caller may not see is no chart at all.
            Chart = data.Chart is { } chart && chart.Values.All(keys.Contains) && keys.Contains(chart.Label)
                ? chart
                : null,
        };
    }

    /* ── Favourites ──────────────────────────────────────────────────────── */

    /// <summary>A user's starred reports, kept on the server so the star follows them to another till or PC.</summary>
    public async Task<ReportFavoritesDto> FavoritesAsync(CancellationToken cancellationToken = default)
    {
        var userId = RequireUser();
        var json = await db.UserPreferences.AsNoTracking()
            .Where(p => p.UserId == userId && p.Key == FavoritesKey)
            .Select(p => p.Value)
            .SingleOrDefaultAsync(cancellationToken);
        return new ReportFavoritesDto(Read(json).Where(byId.ContainsKey).ToList());
    }

    public async Task<ReportFavoritesDto> SetFavoritesAsync(SaveReportFavoritesRequest request, CancellationToken cancellationToken = default)
    {
        var userId = RequireUser();

        // Only real reports, each once, and not an unbounded list.
        var ids = (request.ReportIds ?? []).Where(id => id is not null && byId.ContainsKey(id)).Distinct(StringComparer.Ordinal).Take(MaxFavorites).ToList();
        var json = JsonSerializer.Serialize(ids);
        var now = time.GetUtcNow().UtcDateTime;
        var row = await db.UserPreferences.SingleOrDefaultAsync(p => p.UserId == userId && p.Key == FavoritesKey, cancellationToken);
        if (row is null)
        {
            db.UserPreferences.Add(new UserPreference(userId, FavoritesKey, json, now));
        }
        else
        {
            row.SetValue(json, now);
        }

        await db.SaveChangesAsync(cancellationToken);
        return new ReportFavoritesDto(ids);
    }

    /* ── Small pieces ────────────────────────────────────────────────────── */

    public static ReportDescriptorDto Describe(ReportDescriptor descriptor) => new(
        descriptor.Id,
        descriptor.Name,
        descriptor.Category,
        descriptor.Description,
        descriptor.Icon,
        descriptor.Keywords,
        descriptor.Parameters.Select(p => new ReportParameterDto(p.Kind, p.Required, p.Default, ReportParameterKinds.All[p.Kind].Arguments)).ToList());

    /// <summary>The run's arguments as the report used them — a preset turned into its dates.</summary>
    private static Dictionary<string, string?> Echo(ReportDescriptor descriptor, ReportRun run)
    {
        static string? Date(DateOnly? date) => date?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        static string? Id(int? id) => id?.ToString(CultureInfo.InvariantCulture);

        var values = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var parameter in descriptor.Parameters)
        {
            switch (parameter.Kind)
            {
                case ReportParameterKinds.DateRange:
                    values["from"] = Date(run.From);
                    values["to"] = Date(run.To);
                    break;
                case ReportParameterKinds.Date:
                    values["on"] = Date(run.On);
                    break;
                case ReportParameterKinds.Month:
                    values["month"] = run.Month?.ToString("yyyy-MM", CultureInfo.InvariantCulture);
                    break;
                case ReportParameterKinds.Branch:
                    values["branchId"] = Id(run.BranchId);
                    break;
                case ReportParameterKinds.Doctor:
                    values["doctorId"] = Id(run.DoctorId);
                    break;
                case ReportParameterKinds.Patient:
                    values["patientId"] = Id(run.PatientId);
                    break;
            }
        }

        return values;
    }

    private int RequireUser() => currentUser.UserId ?? throw new ForbiddenException("Sign in to keep favourite reports.");

    private static IEnumerable<string> Read(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<string[]>(json) ?? [];
        }
        catch (JsonException)
        {
            // A malformed preference is a reset, not an outage.
            return [];
        }
    }

    private static int CategoryOrder(string category) => ReportCategories.All.ToList().IndexOf(category) is var index and >= 0 ? index : int.MaxValue;
}

/// <summary>
/// Refuses to start with a broken catalogue (the NSS startup check): a duplicate id, an unknown
/// category, parameter kind or column type, or a report nobody could be allowed to run.
/// </summary>
public static class ReportCatalogValidator
{
    public static void Validate(IEnumerable<IReport> reports)
    {
        var problems = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var descriptor in reports.Select(report => report.Descriptor))
        {
            if (!seen.Add(descriptor.Id)) problems.Add($"Report id '{descriptor.Id}' is used twice.");
            if (!ReportCategories.All.Contains(descriptor.Category)) problems.Add($"Report '{descriptor.Id}' has an unknown category '{descriptor.Category}'.");
            if (descriptor.Permissions.Count == 0) problems.Add($"Report '{descriptor.Id}' names no permission.");
            problems.AddRange(descriptor.Permissions.Where(p => !Permissions.IsDefined(p)).Select(p => $"Report '{descriptor.Id}' names an unknown permission '{p}'."));
            problems.AddRange(descriptor.Parameters.Where(p => !ReportParameterKinds.All.ContainsKey(p.Kind)).Select(p => $"Report '{descriptor.Id}' asks for an unknown parameter kind '{p.Kind}'."));
            problems.AddRange(descriptor.Parameters
                .Where(p => p.Kind == ReportParameterKinds.DateRange && p.Default is not null && !ReportParameterKinds.RangePresets.Contains(p.Default))
                .Select(p => $"Report '{descriptor.Id}' starts its date range at an unknown preset '{p.Default}'."));
            if (descriptor.Parameters.Select(p => p.Kind).Distinct(StringComparer.Ordinal).Count() != descriptor.Parameters.Count)
            {
                problems.Add($"Report '{descriptor.Id}' asks the same question twice.");
            }
        }

        if (problems.Count > 0)
        {
            throw new InvalidOperationException("The report catalogue is invalid: " + string.Join(" ", problems));
        }
    }

    /// <summary>The columns a report declares, checked when it answers (tests run every report).</summary>
    public static IEnumerable<string> ColumnProblems(ReportDescriptor descriptor, IReadOnlyList<ReportColumn> columns)
    {
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var column in columns)
        {
            if (!keys.Add(column.Key)) yield return $"Report '{descriptor.Id}' declares column '{column.Key}' twice.";
            if (!ReportColumnTypes.All.Contains(column.Type)) yield return $"Report '{descriptor.Id}' column '{column.Key}' has an unknown type '{column.Type}'.";
            if (column.Type == ReportColumnTypes.Status && (column.Vocabulary is null || !ReportVocabularies.All.Contains(column.Vocabulary)))
            {
                yield return $"Report '{descriptor.Id}' status column '{column.Key}' names no known vocabulary.";
            }

            if (column.Requires is { } requires && !Permissions.IsDefined(requires)) yield return $"Report '{descriptor.Id}' column '{column.Key}' requires an unknown permission '{requires}'.";
        }
    }
}
