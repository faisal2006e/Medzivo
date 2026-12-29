using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Reports;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using MediCore.Domain.Reports;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Features.Reports.Builder;

/* ── What crosses the wire ───────────────────────────────────────────────── */

public sealed record ReportFieldDto(
    string Key,
    string Label,
    string Type,
    bool Groupable,
    bool Summable,
    bool IsNumber,
    string? Vocabulary,
    string? Lookup);

public sealed record ReportSourceDto(
    string Id,
    string Name,
    string Description,
    string Category,
    IReadOnlyList<ReportParameterDto> Parameters,
    IReadOnlyList<ReportFieldDto> Fields);

public sealed record CustomReportDto(
    int Id,
    string ReportId,
    string Name,
    string? Description,
    string Source,
    string SourceName,
    string Category,
    bool IsActive,
    ReportBlueprint Blueprint,
    DateTime CreatedAt,
    DateTime? UpdatedAt,
    string RowVersion);

public sealed record SaveCustomReportRequest(
    string Name,
    string? Description,
    ReportBlueprint Blueprint,
    bool IsActive = true,
    string? RowVersion = null);

/// <summary>Running a blueprint that has not been saved — the designer's preview.</summary>
public sealed record PreviewReportRequest(ReportBlueprint Blueprint, IReadOnlyDictionary<string, string?>? Arguments);

/* ── The sources, as a set ───────────────────────────────────────────────── */

/// <summary>The report sources this installation has, by id.</summary>
public sealed class ReportSourceRegistry(IEnumerable<IReportSource> sources)
{
    private readonly Dictionary<string, IReportSource> byId = sources.ToDictionary(source => source.Descriptor.Id, StringComparer.Ordinal);

    public IReadOnlyCollection<IReportSource> All => byId.Values;

    public IReportSource? Find(string? id) => id is not null && byId.TryGetValue(id, out var source) ? source : null;

    public IReportSource Require(string? id) =>
        Find(id) ?? throw new NotFoundException($"There is nothing called “{id}” to build a report on.");
}

/// <summary>
/// A saved blueprint, as an ordinary report (docs/32 §3).
///
/// <para>
/// This is the whole of how a built report joins the rest: it answers <see cref="IReport"/>, so the
/// catalogue lists it, the one run endpoint runs it, the viewer draws it, the exporter exports it
/// and the audit log records it — with no second path through any of them. Its permissions are the
/// source's, never its own.
/// </para>
/// </summary>
public sealed class BuiltReport : IReport
{
    private readonly IReportSource source;
    private readonly ReportBlueprint blueprint;

    public BuiltReport(CustomReport saved, IReportSource source, ReportBlueprint blueprint)
    {
        this.source = source;
        this.blueprint = blueprint;
        Descriptor = new ReportDescriptor
        {
            Id = CustomReports.ReportId(saved.Id),
            Name = saved.Name,
            Category = source.Descriptor.Category,
            Description = saved.Description ?? source.Descriptor.Description,
            Icon = "sliders",
            Permissions = source.Descriptor.Permissions,
            Parameters = source.Descriptor.Parameters,
            Keywords = ["built", "custom", source.Descriptor.Name],
        };
    }

    public ReportDescriptor Descriptor { get; }

    public Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default) =>
        source.RunAsync(blueprint, run, cancellationToken);
}

/// <summary>How a built report is named in the catalogue.</summary>
public static class CustomReports
{
    public const string Prefix = "custom-";

    public static string ReportId(int id) => $"{Prefix}{id}";

    public static int? IdOf(string? reportId) =>
        reportId is not null && reportId.StartsWith(Prefix, StringComparison.Ordinal)
            && int.TryParse(reportId[Prefix.Length..], out var id)
            ? id
            : null;
}

/* ── The service ─────────────────────────────────────────────────────────── */

/// <summary>
/// The clinic's own reports (docs/32 §3): listing the sources, keeping the blueprints, and running
/// one that has not been saved so the designer can show what it would answer.
/// </summary>
public sealed class CustomReportService(
    IAppDbContext db,
    ReportSourceRegistry sources,
    ICurrentPermissions currentPermissions) : IBuiltReports
{
    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    /* ── What can be built on ────────────────────────────────────────────── */

    /// <summary>The sources this caller may read, with the fields they may see in each.</summary>
    public async Task<IReadOnlyList<ReportSourceDto>> SourcesAsync(CancellationToken cancellationToken = default)
    {
        var granted = await currentPermissions.GetAsync(cancellationToken);
        return
        [
            .. sources.All
                .Where(source => source.Descriptor.Permissions.All(granted.Has))
                .OrderBy(source => source.Descriptor.Name, StringComparer.CurrentCulture)
                .Select(source => new ReportSourceDto(
                    source.Descriptor.Id,
                    source.Descriptor.Name,
                    source.Descriptor.Description,
                    source.Descriptor.Category,
                    [
                        .. source.Descriptor.Parameters.Select(parameter => new ReportParameterDto(
                            parameter.Kind,
                            parameter.Required,
                            parameter.Default,
                            ReportParameterKinds.All[parameter.Kind].Arguments)),
                    ],
                    [
                        .. source.Descriptor.Fields
                            .Where(field => field.Requires is null || granted.Has(field.Requires))
                            .Select(field => new ReportFieldDto(
                                field.Key,
                                field.Label,
                                field.Type,
                                field.Groupable,
                                field.Summable,
                                field.IsNumber,
                                field.Vocabulary,
                                field.Lookup)),
                    ])),
        ];
    }

    /* ── Keeping them ────────────────────────────────────────────────────── */

    public async Task<IReadOnlyList<CustomReportDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var saved = await db.CustomReports.AsNoTracking()
            .OrderBy(report => report.Name)
            .ToListAsync(cancellationToken);
        return [.. saved.Select(Describe)];
    }

    public async Task<CustomReportDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        Describe(await LoadAsync(id, cancellationToken));

    public async Task<CustomReportDto> CreateAsync(SaveCustomReportRequest request, CancellationToken cancellationToken = default)
    {
        var blueprint = Checked(request.Blueprint);
        var report = new CustomReport(request.Name, request.Description, blueprint.Source, JsonSerializer.Serialize(blueprint, Json));
        report.SetActive(request.IsActive);
        db.CustomReports.Add(report);
        await db.SaveChangesAsync(cancellationToken);
        return Describe(report);
    }

    public async Task<CustomReportDto> UpdateAsync(int id, SaveCustomReportRequest request, CancellationToken cancellationToken = default)
    {
        var report = await LoadAsync(id, cancellationToken);
        db.ExpectRowVersion(report, request.RowVersion);
        var blueprint = Checked(request.Blueprint);
        report.Update(request.Name, request.Description, blueprint.Source, JsonSerializer.Serialize(blueprint, Json));
        report.SetActive(request.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return Describe(report);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var report = await LoadAsync(id, cancellationToken);
        db.CustomReports.Remove(report);
        await db.SaveChangesAsync(cancellationToken);
    }

    /* ── Running one ─────────────────────────────────────────────────────── */

    /// <summary>
    /// The blueprint on the screen as a report, checked but not saved — which the caller then runs
    /// through <see cref="ReportsService"/> like any other.
    ///
    /// <para>
    /// This service does not run it itself on purpose: the one that runs reports has to ask which
    /// built reports exist, and a service that both asked and answered would be a circle the
    /// container cannot resolve.
    /// </para>
    /// </summary>
    public IReport Open(ReportBlueprint wanted)
    {
        var blueprint = Checked(wanted);
        var source = sources.Require(blueprint.Source);
        return new BuiltReport(new CustomReport("Preview", null, blueprint.Source, "{}"), source, blueprint);
    }

    /* ── As reports ──────────────────────────────────────────────────────── */

    public async Task<IReadOnlyList<IReport>> AvailableAsync(CancellationToken cancellationToken = default)
    {
        var saved = await db.CustomReports.AsNoTracking()
            .Where(report => report.IsActive)
            .ToListAsync(cancellationToken);

        var built = new List<IReport>(saved.Count);
        foreach (var report in saved)
        {
            // A blueprint that no longer fits its source is left out of the catalogue rather than
            // breaking it; running it directly still says what is wrong with it.
            if (TryOpen(report, out var one))
            {
                built.Add(one);
            }
        }

        return built;
    }

    public async Task<IReport?> FindAsync(string reportId, CancellationToken cancellationToken = default)
    {
        if (CustomReports.IdOf(reportId) is not { } id)
        {
            return null;
        }

        var report = await db.CustomReports.AsNoTracking().FirstOrDefaultAsync(saved => saved.Id == id, cancellationToken);
        if (report is null || !report.IsActive)
        {
            return null;
        }

        var source = sources.Require(report.Source);
        var blueprint = Read(report);
        ReportBlueprintCheck.Check(source.Descriptor, blueprint);
        return new BuiltReport(report, source, blueprint);
    }

    /* ── The small print ─────────────────────────────────────────────────── */

    private bool TryOpen(CustomReport report, out IReport built)
    {
        try
        {
            var source = sources.Require(report.Source);
            var blueprint = Read(report);
            ReportBlueprintCheck.Check(source.Descriptor, blueprint);
            built = new BuiltReport(report, source, blueprint);
            return true;
        }
        catch (Exception problem) when (problem is ValidationFailedException or NotFoundException or JsonException)
        {
            built = null!;
            return false;
        }
    }

    private ReportBlueprint Checked(ReportBlueprint blueprint)
    {
        var source = sources.Require(blueprint.Source);
        ReportBlueprintCheck.Check(source.Descriptor, blueprint);
        return blueprint;
    }

    private static ReportBlueprint Read(CustomReport report) =>
        JsonSerializer.Deserialize<ReportBlueprint>(report.Blueprint, Json)
        ?? throw ValidationFailedException.ForField("blueprint", "This report's blueprint cannot be read.");

    private async Task<CustomReport> LoadAsync(int id, CancellationToken cancellationToken) =>
        await db.CustomReports.FirstOrDefaultAsync(report => report.Id == id, cancellationToken)
        ?? throw new NotFoundException("There is no such report.");

    private CustomReportDto Describe(CustomReport report)
    {
        var source = sources.Find(report.Source);
        return new CustomReportDto(
            report.Id,
            CustomReports.ReportId(report.Id),
            report.Name,
            report.Description,
            report.Source,
            source?.Descriptor.Name ?? report.Source,
            source?.Descriptor.Category ?? ReportCategories.Clinical,
            report.IsActive,
            Read(report),
            report.CreatedAt,
            report.UpdatedAt,
            RowVersions.Encode(report.RowVersion));
    }
}
