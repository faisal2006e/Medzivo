using MediCore.Api.Authorization;
using MediCore.Api.Tenancy;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

/// <summary>
/// MediCore Support's visits to this clinic (docs/27), under Settings: who from MediCore came in, why and
/// when — and a way to end a visit at once, which switches the temporary account off. The visits are
/// MediCore's own records, kept in the platform database; with one clinic per installation there are none.
/// </summary>
[ApiController]
[Route("api/support-sessions")]
public sealed class SupportSessionsController(ISupportVisits visits, ITenantContext tenant, ICurrentUser currentUser) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Settings.View, P.Settings.Update)]
    public Task<IReadOnlyList<SupportSessionDto>> List(CancellationToken cancellationToken) =>
        tenant.Clinic is { } clinic
            ? visits.ListAsync(clinic.ClinicId, cancellationToken)
            : Task.FromResult<IReadOnlyList<SupportSessionDto>>([]);

    /// <summary>Allowed on a read-only clinic too: ending someone's access is never held back by an unpaid plan.</summary>
    [HttpPost("{id:long}/end")]
    [HasPermission(P.Settings.Update)]
    [AllowedWhenReadOnly]
    public Task<SupportSessionDto> End(long id, CancellationToken cancellationToken) =>
        tenant.Clinic is { } clinic
            ? visits.EndAsync(clinic, id, currentUser.UserName ?? "system", cancellationToken)
            : throw NotFoundException.For("Support visit", id);
}
