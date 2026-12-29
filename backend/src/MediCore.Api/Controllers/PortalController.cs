using MediCore.Api.Authorization;
using MediCore.Api.Security;
using MediCore.Api.Tenancy;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Portal;
using MediCore.Application.Features.Printing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MediCore.Api.Controllers;

public sealed record PortalUrlDto(string Url);

/// <summary>The patient portal (spec §13): one patient, their own released records.</summary>
[ApiController]
[Route("api/portal")]
public sealed class PortalController(PortalService portal, LoginThrottle throttle, ITenantContext tenant) : ControllerBase
{
    [HttpPost("login")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<NoContentResult> Login(PortalLogin request, CancellationToken cancellationToken)
    {
        // The name goes in by itself: it is trimmed there, so spaces before it do not make it another name.
        throttle.EnsureAllowed(HttpContext.Connection.RemoteIpAddress?.ToString(), request.Login ?? string.Empty, tenant.Scope + "portal:");
        var (token, expiresAt) = await portal.LoginAsync(request, cancellationToken);
        PortalCookie.Write(Response, token, expiresAt);
        return NoContent();
    }

    [HttpPost("logout")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<NoContentResult> Logout(CancellationToken cancellationToken)
    {
        if (PortalCookie.Read(Request) is { Length: > 0 } token)
        {
            await portal.LogoutAsync(token, cancellationToken);
        }

        PortalCookie.Clear(Response);
        return NoContent();
    }

    [HttpGet("me")]
    [PortalSelf]
    public Task<PortalMeDto> Me(CancellationToken cancellationToken) => portal.MeAsync(cancellationToken);

    /// <summary>Ends this session too: the patient signs in again with the new password.</summary>
    [HttpPost("change-password")]
    [PortalSelf]
    public async Task<NoContentResult> ChangePassword(PortalChangePassword request, CancellationToken cancellationToken)
    {
        await portal.ChangePasswordAsync(request, cancellationToken);
        PortalCookie.Clear(Response);
        return NoContent();
    }

    [HttpPut("contact")]
    [PortalPatient]
    public Task<PortalMeDto> SaveContact(SavePortalContact request, CancellationToken cancellationToken) => portal.SaveContactAsync(request, cancellationToken);

    [HttpGet("overview")]
    [PortalPatient]
    public Task<PortalOverviewDto> Overview(CancellationToken cancellationToken) => portal.OverviewAsync(cancellationToken);

    [HttpGet("records/{kind}/{id:int}")]
    [PortalPatient]
    public Task<PrintDocumentDto> Record(string kind, int id, CancellationToken cancellationToken) => portal.OpenAsync(kind, id, cancellationToken);

    [HttpPost("documents/{id:int}/link")]
    [PortalPatient]
    public async Task<PortalUrlDto> Document(int id, CancellationToken cancellationToken) => new(await portal.DocumentUrlAsync(id, cancellationToken));
}
