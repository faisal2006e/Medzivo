using System.Text.Json;
using MediCore.Api.Authorization;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Features.Audit;
using MediCore.Application.Features.Settings;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

[ApiController]
[Route("api/branches")]
public sealed class BranchesController(BranchService branches, GridService grids) : ControllerBase
{
    [HttpGet]
    [Authenticated]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(BranchesGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [Authenticated]
    public Task<BranchDto> Get(int id, CancellationToken cancellationToken) => branches.GetAsync(id, cancellationToken);

    [HttpGet("lookup")]
    [Authenticated]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => branches.LookupAsync(request, cancellationToken);

    [HttpPost]
    [HasPermission(P.Settings.Update)]
    public async Task<CreatedAtActionResult> Create(SaveBranchRequest request, CancellationToken cancellationToken)
    {
        var branch = await branches.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = branch.Id }, branch);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Settings.Update)]
    public Task<BranchDto> Update(int id, SaveBranchRequest request, CancellationToken cancellationToken) => branches.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [HasPermission(P.Settings.Update)]
    public Task<BranchDto> Activate(int id, CancellationToken cancellationToken) => branches.SetActiveAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/deactivate")]
    [HasPermission(P.Settings.Update)]
    public Task<BranchDto> Deactivate(int id, CancellationToken cancellationToken) => branches.SetActiveAsync(id, false, cancellationToken);

    [HttpPost("{id:int}/set-default")]
    [HasPermission(P.Settings.Update)]
    public Task<BranchDto> SetDefault(int id, CancellationToken cancellationToken) => branches.SetDefaultAsync(id, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Settings.Update)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await branches.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}

/// <summary>The ported grid's column-settings adapter (BackOffice-Web's GridColumnAccess via NSS).</summary>
[ApiController]
[Route("api/grid-column-access")]
public sealed class GridColumnAccessController(GridColumnAccessService columnAccess) : ControllerBase
{
    [HttpGet("me/{gridId}")]
    [Authenticated]
    public Task<GridColumnAccessDto> Mine(string gridId, CancellationToken cancellationToken) => columnAccess.GetMineAsync(gridId, cancellationToken);

    [HttpGet("me/{gridId}/version")]
    [Authenticated]
    public Task<GridVersionDto> MyVersion(string gridId, CancellationToken cancellationToken) => columnAccess.GetMyVersionAsync(gridId, cancellationToken);

    [HttpPut("me")]
    [Authenticated]
    public Task<SavedCountDto> SaveMine(SaveMyColumnsRequest request, CancellationToken cancellationToken) => columnAccess.SaveMineAsync(request, cancellationToken);

    [HttpDelete("me/{gridId}")]
    [Authenticated]
    public Task<ResetDto> ResetMine(string gridId, CancellationToken cancellationToken) => columnAccess.ResetMineAsync(gridId, cancellationToken);

    [HttpGet("default/{gridId}")]
    [HasPermission(P.Settings.Update)]
    public Task<GridColumnAccessDto> Default(string gridId, CancellationToken cancellationToken) => columnAccess.GetDefaultAsync(gridId, cancellationToken);

    [HttpPut("default/{gridId}")]
    [HasPermission(P.Settings.Update)]
    public Task<SavedCountDto> SaveDefault(string gridId, SaveDefaultColumnsRequest request, CancellationToken cancellationToken) =>
        columnAccess.SaveDefaultAsync(gridId, request, cancellationToken);

    [HttpDelete("default/{gridId}")]
    [HasPermission(P.Settings.Update)]
    public Task<ResetDto> ResetDefault(string gridId, CancellationToken cancellationToken) => columnAccess.ResetDefaultAsync(gridId, cancellationToken);
}

/// <summary>
/// Language &amp; region: every signed-in user reads it (every screen formats with it); only
/// Settings.Update changes it. The literal route wins over <c>api/settings/{group}</c>.
/// </summary>
[ApiController]
[Route("api/settings/regional")]
public sealed class RegionalController(RegionalService regional) : ControllerBase
{
    [HttpGet]
    [Authenticated]
    public Task<RegionalDto> Get(CancellationToken cancellationToken) => regional.GetAsync(cancellationToken);

    [HttpGet("defaults")]
    [HasPermission(P.Settings.View, P.Settings.Update)]
    public Task<Domain.Settings.RegionalSettings> Defaults([FromQuery] string? country, CancellationToken cancellationToken) =>
        regional.DefaultsAsync(country, cancellationToken);

    [HttpPut]
    [HasPermission(P.Settings.Update)]
    public Task<Domain.Settings.RegionalSettings> Update(Domain.Settings.RegionalSettings request, CancellationToken cancellationToken) =>
        regional.UpdateAsync(request, cancellationToken);
}

/// <summary>What the sign-in page needs before anyone signs in.</summary>
[ApiController]
[Route("api/public")]
public sealed class PublicController(
    RegionalService regional,
    Application.Features.Platform.HostService host,
    MediCore.Api.Security.SignUpThrottle throttle,
    Microsoft.Extensions.Options.IOptions<Application.Features.Platform.PlatformOptions> platform,
    Application.Common.Abstractions.ITenantContext tenant) : ControllerBase
{
    /// <summary>
    /// Signing up lives in the platform database, and this controller answers the very
    /// first request a clinic's app makes — so the service is fetched only when a sign-up route is
    /// actually used. With one clinic per installation there is no platform database to fetch it from,
    /// and no website offering to make clinics either: those routes are simply not there.
    /// </summary>
    private Application.Features.Platform.SignUps.SignUpService SignUps =>
        tenant.IsMultiTenant
            ? HttpContext.RequestServices.GetRequiredService<Application.Features.Platform.SignUps.SignUpService>()
            : throw new Domain.Common.NotFoundException("This installation has one clinic, and does not take sign-ups.");

    /// <summary>The clinic's name and region; on the admin portal and the finder, the country new clinics start in.</summary>
    [HttpGet("regional")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public Task<PublicRegionalDto> Regional(CancellationToken cancellationToken) =>
        tenant.IsMultiTenant && tenant.Clinic is null
            ? Task.FromResult(new PublicRegionalDto("Medzivo", Domain.Settings.RegionalDefaults.ForCountry(platform.Value.Country, new Domain.Settings.RegionalSettings())))
            : regional.PublicAsync(cancellationToken);

    /// <summary>What this address is (docs/21 §1): it always answers, so the web app can show the right page.</summary>
    [HttpGet("host")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public Application.Features.Platform.HostDto Host() => host.Get();

    /// <summary>The plans on offer, for the website's price list: the same ones the admin portal keeps.</summary>
    [HttpGet("plans")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public Task<Application.Features.Platform.SignUps.PriceListDto> Plans(CancellationToken cancellationToken) => SignUps.PricesAsync(cancellationToken);

    /// <summary>Whether the website should offer a sign-up form at all.</summary>
    [HttpGet("sign-up")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public async Task<object> SignUpOpen(CancellationToken cancellationToken) =>
        new { open = tenant.IsMultiTenant && await SignUps.IsOpenAsync(cancellationToken) };

    /// <summary>
    /// Somebody asks for a clinic. This writes one row and sends one email: no clinic, no database and
    /// no account exist until the link in that email is opened.
    /// </summary>
    [HttpPost("sign-up")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public async Task<Application.Features.Platform.SignUps.SignUpAsked> SignUp(
        Application.Features.Platform.SignUps.SignUpRequest request,
        CancellationToken cancellationToken)
    {
        throttle.EnsureAllowed(HttpContext.Connection.RemoteIpAddress?.ToString());
        return await SignUps.AskAsync(request, HttpContext.Connection.RemoteIpAddress?.ToString(), cancellationToken);
    }

    /// <summary>The link from that email: this is what creates the clinic, and it works once.</summary>
    [HttpPost("sign-up/verify")]
    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public Task<Application.Features.Platform.SignUps.SignUpDone> VerifySignUp(
        VerifySignUpRequest request,
        CancellationToken cancellationToken) => SignUps.VerifyAsync(request.Token, cancellationToken);
}

/// <summary>The code out of the link in the email.</summary>
public sealed record VerifySignUpRequest(string Token);

[ApiController]
[Route("api/settings")]
public sealed class SettingsController(SettingsService settings) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Settings.View)]
    public Task<IReadOnlyDictionary<string, object>> All(CancellationToken cancellationToken) => settings.GetAllAsync(cancellationToken);

    [HttpGet("{group}")]
    [HasPermission(P.Settings.View)]
    public Task<object> Group(string group, CancellationToken cancellationToken) => settings.GetGroupAsync(group, cancellationToken);

    [HttpPut("{group}")]
    [HasPermission(P.Settings.Update)]
    public Task<object> Update(string group, [FromBody] JsonElement body, CancellationToken cancellationToken) =>
        settings.UpdateGroupAsync(group, body, cancellationToken);
}

/// <summary>The business logo: a stored image, changed only here (a PUT of the business group keeps it).</summary>
[ApiController]
[Route("api/settings/logo")]
public sealed class BusinessLogoController(BusinessLogoService logo) : ControllerBase
{
    private const long LogoRequestLimit = BusinessLogoService.MaxLogoBytes + (64 * 1024);

    [HttpPost]
    [HasPermission(P.Settings.Update)]
    [RequestSizeLimit(LogoRequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = LogoRequestLimit)]
    public async Task<Domain.Settings.BusinessSettings> Set(IFormFile file, CancellationToken cancellationToken)
    {
        await using var stream = file.OpenReadStream();
        return await logo.SetAsync(stream, file.Length, cancellationToken);
    }

    [HttpDelete]
    [HasPermission(P.Settings.Update)]
    public Task<Domain.Settings.BusinessSettings> Remove(CancellationToken cancellationToken) => logo.RemoveAsync(cancellationToken);
}

/// <summary>How each document type is numbered (docs/16 §5).</summary>
[ApiController]
[Route("api/document-sequences")]
public sealed class DocumentSequencesController(NumberingService numbering) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Settings.View)]
    public Task<IReadOnlyList<DocumentSequenceDto>> List(CancellationToken cancellationToken) => numbering.ListAsync(cancellationToken);

    [HttpPut("{documentType}")]
    [HasPermission(P.Settings.Update)]
    public Task<DocumentSequenceDto> Update(Domain.Settings.SequenceKind documentType, UpdateDocumentSequenceRequest request, CancellationToken cancellationToken) =>
        numbering.UpdateAsync(documentType, request, cancellationToken);
}

/// <summary>The audit log (AuditLog.View): read-only, newest first.</summary>
[ApiController]
[Route("api/audit-logs")]
public sealed class AuditLogsController(AuditLogService audit, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.AuditLog.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(AuditLogsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("facets")]
    [HasPermission(P.AuditLog.View)]
    public Task<AuditLogFacetsDto> Facets(CancellationToken cancellationToken) => audit.FacetsAsync(cancellationToken);

    [HttpGet("{id:long}")]
    [HasPermission(P.AuditLog.View)]
    public Task<AuditLogDto> Get(long id, CancellationToken cancellationToken) => audit.GetAsync(id, cancellationToken);
}

/// <summary>
/// Settings → Storage (docs/26 §5): where the clinic's files are kept, and its own bucket instead of
/// MediCore's storage — used only once a file written there reads back.
/// </summary>
[ApiController]
[Route("api/settings/storage")]
public sealed class StorageSettingsController(Application.Features.Settings.Storage.ClinicStorageService storage) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Settings.View)]
    public Task<Application.Features.Settings.Storage.ClinicStorageDto> Get(CancellationToken cancellationToken) => storage.GetAsync(cancellationToken);

    [HttpPut]
    [HasPermission(P.Settings.Update)]
    public Task<Application.Features.Settings.Storage.ClinicStorageDto> Save(Application.Features.Settings.Storage.SaveFileStoreRequest request, CancellationToken cancellationToken) =>
        storage.SaveAsync(request, cancellationToken);

    [HttpPost("test")]
    [HasPermission(P.Settings.Update)]
    public Task<Application.Features.Platform.Storage.StorageTestResultDto> Test(CancellationToken cancellationToken) => storage.TestAsync(cancellationToken);

    [HttpDelete]
    [HasPermission(P.Settings.Update)]
    public Task<Application.Features.Settings.Storage.ClinicStorageDto> Stop(CancellationToken cancellationToken) => storage.StopAsync(cancellationToken);
}
