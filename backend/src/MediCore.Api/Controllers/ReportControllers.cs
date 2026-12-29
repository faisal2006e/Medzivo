using System.Text.Json;
using MediCore.Api.Authorization;
using MediCore.Api.Tenancy;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Reports;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Email;
using MediCore.Application.Features.Reports.Builder;
using MediCore.Application.Features.Reports.Schedules;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

/// <summary>
/// The reports (docs/16 §1). Signed-in callers only; which reports, lists and columns each one
/// gets is decided per report by <see cref="ReportsService"/> — an unknown report and one the
/// caller may not run both answer 404.
/// </summary>
[ApiController]
[Route("api/reports")]
public sealed class ReportsController(ReportsService reports, ReportLookupService lookups) : ControllerBase
{
    [HttpGet]
    [Authenticated]
    public Task<ReportCatalogDto> Catalog(CancellationToken cancellationToken) => reports.CatalogAsync(cancellationToken);

    [HttpGet("lookups/{kind}")]
    [Authenticated]
    public Task<LookupResult> Lookup(string kind, [FromQuery] LookupRequest request, CancellationToken cancellationToken) =>
        lookups.LookupAsync(kind, request, cancellationToken);

    /// <summary>Runs a report with a flat JSON object of arguments (<c>{"from":"2026-09-01","to":"2026-09-14","branchId":2}</c>).</summary>
    [HttpPost("{reportId}/run")]
    [Authenticated]
    [AllowedWhenReadOnly]
    public Task<ReportResultDto> Run(string reportId, [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] JsonElement body, CancellationToken cancellationToken) =>
        reports.RunAsync(reportId, ReportArguments.FromJson(body), export: false, cancellationToken);

    /// <summary>The same run for a file or a print: the higher row cap, Report.Export, and its own audit entry.</summary>
    [HttpPost("{reportId}/export")]
    [HasPermission(P.Report.Export)]
    [AllowedWhenReadOnly]
    public Task<ReportResultDto> Export(string reportId, [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] JsonElement body, CancellationToken cancellationToken) =>
        reports.RunAsync(reportId, ReportArguments.FromJson(body), export: true, cancellationToken);

    [HttpGet("favorites")]
    [Authenticated]
    public Task<ReportFavoritesDto> Favorites(CancellationToken cancellationToken) => reports.FavoritesAsync(cancellationToken);

    [HttpPut("favorites")]
    [Authenticated]
    public Task<ReportFavoritesDto> SaveFavorites(SaveReportFavoritesRequest request, CancellationToken cancellationToken) =>
        reports.SetFavoritesAsync(request, cancellationToken);
}

/// <summary>The dashboard (Dashboard.View); each card and chart also needs the matching report permission.</summary>
[ApiController]
[Route("api/dashboard")]
public sealed class DashboardController(DashboardService dashboard) : ControllerBase
{
    [HttpGet("summary")]
    [HasPermission(P.Dashboard.View)]
    public Task<DashboardSummaryDto> Summary([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] int? branchId, CancellationToken cancellationToken) =>
        dashboard.SummaryAsync(from, to, branchId, cancellationToken);

    [HttpGet("charts")]
    [HasPermission(P.Dashboard.View)]
    public Task<DashboardChartsDto> Charts([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] int? branchId, CancellationToken cancellationToken) =>
        dashboard.ChartsAsync(from, to, branchId, cancellationToken);
}

/// <summary>
/// The clinic's own reports (docs/32). Building one is <c>Report.Build</c>; running one is the
/// permission its source needs, checked by <see cref="ReportsService"/> like any other report —
/// so this controller never answers with a clinic's rows, only with what a report is made of.
/// </summary>
[ApiController]
[Route("api/report-builder")]
public sealed class ReportBuilderController(CustomReportService reports, ReportsService runner) : ControllerBase
{
    /// <summary>The tables a report may be built on, with the fields this caller may see in each.</summary>
    [HttpGet("sources")]
    [HasPermission(P.Report.Build)]
    public Task<IReadOnlyList<ReportSourceDto>> Sources(CancellationToken cancellationToken) => reports.SourcesAsync(cancellationToken);

    [HttpGet]
    [HasPermission(P.Report.Build)]
    public Task<IReadOnlyList<CustomReportDto>> List(CancellationToken cancellationToken) => reports.ListAsync(cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Report.Build)]
    public Task<CustomReportDto> Get(int id, CancellationToken cancellationToken) => reports.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Report.Build)]
    public async Task<CreatedAtActionResult> Create(SaveCustomReportRequest request, CancellationToken cancellationToken)
    {
        var report = await reports.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = report.Id }, report);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Report.Build)]
    public Task<CustomReportDto> Update(int id, SaveCustomReportRequest request, CancellationToken cancellationToken) =>
        reports.UpdateAsync(id, request, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Report.Build)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await reports.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    /// <summary>What the blueprint on the screen would answer, without saving it (docs/32 §3).</summary>
    [HttpPost("preview")]
    [HasPermission(P.Report.Build)]
    [AllowedWhenReadOnly]
    public Task<ReportResultDto> Preview(PreviewReportRequest request, CancellationToken cancellationToken) =>
        runner.RunAsync(
            reports.Open(request.Blueprint),
            new ReportArguments(request.Arguments ?? new Dictionary<string, string?>()),
            export: false,
            on: null,
            cancellationToken: cancellationToken);
}

/// <summary>
/// Reports that send themselves (docs/32 §6), and the mailbox they go out from.
///
/// <para>
/// Scheduling a report is exporting it on a timer, so it is <c>Report.Export</c> that governs it —
/// and the run itself is made with the permissions of whoever made the schedule, never the server's.
/// The mailbox is a clinic setting like any other.
/// </para>
/// </summary>
[ApiController]
[Route("api/report-schedules")]
public sealed class ReportSchedulesController(ReportScheduleService schedules, ReportScheduleRunner runner) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Report.Export)]
    public Task<IReadOnlyList<ReportScheduleDto>> List(CancellationToken cancellationToken) => schedules.ListAsync(cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Report.Export)]
    public Task<ReportScheduleDto> Get(int id, CancellationToken cancellationToken) => schedules.GetAsync(id, cancellationToken);

    [HttpGet("{id:int}/deliveries")]
    [HasPermission(P.Report.Export)]
    public Task<IReadOnlyList<ReportDeliveryDto>> Deliveries(int id, CancellationToken cancellationToken) =>
        schedules.DeliveriesAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Report.Export)]
    public async Task<CreatedAtActionResult> Create(SaveReportScheduleRequest request, CancellationToken cancellationToken)
    {
        var schedule = await schedules.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = schedule.Id }, schedule);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Report.Export)]
    public Task<ReportScheduleDto> Update(int id, SaveReportScheduleRequest request, CancellationToken cancellationToken) =>
        schedules.UpdateAsync(id, request, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Report.Export)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await schedules.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    /// <summary>
    /// Sends it now rather than waiting for the clock: to everybody, or as a test to one address.
    ///
    /// <para>
    /// Run with <b>your</b> permissions, not the owner's, so the button cannot show you figures your
    /// role does not allow. It is open on a read-only clinic for the same reason running a report is:
    /// it reads the clinic and writes only the line that says it went.
    /// </para>
    /// </summary>
    [HttpPost("{id:int}/run")]
    [HasPermission(P.Report.Export)]
    [AllowedWhenReadOnly]
    public Task<ReportDeliveryDto> Run(int id, RunReportScheduleRequest request, CancellationToken cancellationToken) =>
        runner.RunNowAsync(id, request, cancellationToken);
}

/// <summary>The mailbox the clinic's own post goes out from (docs/32 §6).</summary>
[ApiController]
[Route("api/settings/mailbox")]
public sealed class ClinicMailboxController(ClinicMailService mail) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Settings.View)]
    public Task<ClinicMailboxDto> Get(CancellationToken cancellationToken) => mail.GetAsync(cancellationToken);

    [HttpPut]
    [HasPermission(P.Settings.Update)]
    public Task<ClinicMailboxDto> Save(SaveClinicMailboxRequest request, CancellationToken cancellationToken) =>
        mail.SaveAsync(request, cancellationToken);

    /// <summary>Sends a test. It is the only thing that can make the switch below turn on.</summary>
    [HttpPost("test")]
    [HasPermission(P.Settings.Update)]
    public Task<EmailResult> Test(SendTestEmailRequest request, CancellationToken cancellationToken) =>
        mail.TestAsync(request, cancellationToken);

    [HttpPost("enable")]
    [HasPermission(P.Settings.Update)]
    public Task<ClinicMailboxDto> Enable(CancellationToken cancellationToken) => mail.SetEnabledAsync(true, cancellationToken);

    [HttpPost("disable")]
    [HasPermission(P.Settings.Update)]
    public Task<ClinicMailboxDto> Disable(CancellationToken cancellationToken) => mail.SetEnabledAsync(false, cancellationToken);
}

/// <summary>
/// The emails a clinic designed (docs/33): the blocks, and what each kind of message may say.
///
/// <para>
/// Designing one is a settings change, like the label templates. Nothing here sends anything — the
/// schedules and the send actions do that, each with its own permission.
/// </para>
/// </summary>
[ApiController]
[Route("api/email-templates")]
public sealed class EmailTemplatesController(EmailTemplateService templates) : ControllerBase
{
    /// <summary>The kinds of message, with the merge fields each one provides.</summary>
    [HttpGet("kinds")]
    [HasPermission(P.Settings.View)]
    public IReadOnlyList<EmailTemplateKindDto> Kinds() => EmailTemplateService.Kinds();

    [HttpGet]
    [HasPermission(P.Settings.View)]
    public Task<IReadOnlyList<EmailTemplateDto>> List(CancellationToken cancellationToken) => templates.ListAsync(cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Settings.View)]
    public Task<EmailTemplateDto> Get(int id, CancellationToken cancellationToken) => templates.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Settings.Update)]
    public async Task<CreatedAtActionResult> Create(SaveEmailTemplateRequest request, CancellationToken cancellationToken)
    {
        var template = await templates.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = template.Id }, template);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Settings.Update)]
    public Task<EmailTemplateDto> Update(int id, SaveEmailTemplateRequest request, CancellationToken cancellationToken) =>
        templates.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/default")]
    [HasPermission(P.Settings.Update)]
    public Task<EmailTemplateDto> MakeDefault(int id, CancellationToken cancellationToken) => templates.MakeDefaultAsync(id, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Settings.Update)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await templates.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    /// <summary>What it would look like, filled in with the examples the fields carry.</summary>
    [HttpPost("preview")]
    [HasPermission(P.Settings.View)]
    [AllowedWhenReadOnly]
    public EmailPreviewDto Preview(PreviewEmailTemplateRequest request) => templates.Preview(request);
}
