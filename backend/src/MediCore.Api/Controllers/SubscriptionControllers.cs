using MediCore.Api.Authorization;
using MediCore.Api.Tenancy;
using MediCore.Application.Features.Platform;
using MediCore.Application.Features.Platform.Payments;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

/// <summary>
/// The clinic's own subscription: the plan it is on, what its dates mean, and the plans it
/// could move to. Moving plan is asked for here, or paid for by bank transfer, and answered in the
/// admin portal. Asking works on a read-only clinic too — owing money must not stop a clinic putting it right.
/// </summary>
[ApiController]
[Route("api/subscription")]
public sealed class SubscriptionController(
    SubscriptionService subscriptions,
    BankTransferService transfers) : ControllerBase
{
    /// <summary>The slip, and a little room for the fields that come with it.</summary>
    private const long TransferRequestLimit = BankTransferService.MaxProofBytes + (64 * 1024);

    [HttpGet]
    [HasPermission(P.Settings.View, P.Settings.Update)]
    public Task<ClinicSubscriptionDto> Get(CancellationToken cancellationToken) => subscriptions.GetAsync(cancellationToken);

    [HttpPost("request")]
    [HasPermission(P.Settings.Update)]
    [AllowedWhenReadOnly]
    public Task<PlanRequestDto> Ask(ChangePlanRequest request, CancellationToken cancellationToken) =>
        subscriptions.RequestAsync(request, cancellationToken);

    /// <summary>
    /// The clinic says it has sent a bank transfer, with the slip. Nothing about the clinic changes here:
    /// Medzivo checks its own statement, and accepting the transfer is what records the payment.
    /// </summary>
    [HttpPost("transfer")]
    [HasPermission(P.Settings.Update)]
    [AllowedWhenReadOnly]
    [RequestSizeLimit(TransferRequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = TransferRequestLimit)]
    public async Task<ObjectResult> Transfer(
        [FromForm] ClaimTransferRequest request,
        IFormFile file,
        CancellationToken cancellationToken)
    {
        await using var stream = file.OpenReadStream();
        return StatusCode(StatusCodes.Status201Created, await transfers.ClaimAsync(request, stream, file.Length, cancellationToken));
    }

    /// <summary>The slip itself (not enveloped), shown inline; never cached by the browser or a proxy.</summary>
    [HttpGet("transfer/{claimId:long}/slip")]
    [HasPermission(P.Settings.View, P.Settings.Update)]
    public async Task<FileContentResult> Slip(long claimId, CancellationToken cancellationToken)
    {
        var proof = await transfers.MyProofAsync(claimId, cancellationToken);
        Response.Headers.CacheControl = "private, no-store";
        return File(proof.Content, proof.ContentType, proof.FileName);
    }

    [HttpPost("request/{requestId:long}/withdraw")]
    [HasPermission(P.Settings.Update)]
    [AllowedWhenReadOnly]
    public async Task<NoContentResult> Withdraw(long requestId, CancellationToken cancellationToken)
    {
        await subscriptions.WithdrawAsync(requestId, cancellationToken);
        return NoContent();
    }
}
