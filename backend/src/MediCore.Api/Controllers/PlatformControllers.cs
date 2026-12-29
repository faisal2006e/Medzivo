using MediCore.Api.Authorization;
using MediCore.Api.Security;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MediCore.Api.Controllers;

/// <summary>Signing in to the admin portal (docs/21 §2). Only on <c>admin.{domain}</c> (the tenant resolver).</summary>
[ApiController]
[Route("api/platform/auth")]
public sealed class PlatformAuthController(PlatformAuthService auth, LoginThrottle throttle) : ControllerBase
{
    private const string ThrottleScope = "platform:";

    [HttpPost("login")]
    [AllowAnonymous]
    public async Task<PlatformLoginStep> Login(PlatformLoginRequest request, CancellationToken cancellationToken)
    {
        throttle.EnsureAllowed(HttpContext.Connection.RemoteIpAddress?.ToString(), request.Email ?? string.Empty, ThrottleScope);
        var result = await auth.LoginAsync(request, cancellationToken);
        if (result.Refresh is { } refresh)
        {
            PlatformRefreshCookie.Write(Response, refresh.Token, refresh.ExpiresAt);
        }

        return result.Step;
    }

    [HttpPost("setup")]
    [AllowAnonymous]
    public async Task<PlatformSessionDto> Setup(PlatformSetupRequest request, CancellationToken cancellationToken) =>
        Keep(await auth.SetupAsync(request, cancellationToken));

    [HttpPost("code")]
    [AllowAnonymous]
    public async Task<PlatformSessionDto> Code(PlatformCodeRequest request, CancellationToken cancellationToken) =>
        Keep(await auth.CodeAsync(request, cancellationToken));

    [HttpPost("refresh")]
    [AllowAnonymous]
    public async Task<PlatformSessionDto> Refresh(CancellationToken cancellationToken)
    {
        try
        {
            return Keep(await auth.RefreshAsync(PlatformRefreshCookie.Read(Request), cancellationToken));
        }
        catch (AuthenticationFailedException)
        {
            PlatformRefreshCookie.Clear(Response);
            throw;
        }
    }

    /// <summary>Anonymous on purpose: someone whose access token expired must still be able to sign out.</summary>
    [HttpPost("logout")]
    [AllowAnonymous]
    public async Task<NoContentResult> Logout(CancellationToken cancellationToken)
    {
        await auth.LogoutAsync(PlatformRefreshCookie.Read(Request), cancellationToken);
        PlatformRefreshCookie.Clear(Response);
        return NoContent();
    }

    [HttpGet("me")]
    [PlatformSelf]
    public Task<PlatformUserDto> Me(CancellationToken cancellationToken) => auth.MeAsync(cancellationToken);

    [HttpPost("change-password")]
    [PlatformSelf]
    public async Task<PlatformSessionDto> ChangePassword(PlatformChangePasswordRequest request, CancellationToken cancellationToken) =>
        Keep(await auth.ChangePasswordAsync(request, cancellationToken));

    private PlatformSessionDto Keep(PlatformAuthResult result)
    {
        PlatformRefreshCookie.Write(Response, result.Refresh.Token, result.Refresh.ExpiresAt);
        return result.Session;
    }
}

/// <summary>
/// The mailbox MediCore sends from (docs/29 §1). It cannot be switched on until a test message has
/// actually left the building, and a test that fails switches it off again.
/// </summary>
[ApiController]
[Route("api/platform/email")]
public sealed class PlatformEmailController(Application.Features.Platform.Email.EmailService email) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<Application.Features.Platform.Email.EmailSettingsDto> Get(CancellationToken cancellationToken) =>
        email.GetAsync(cancellationToken);

    [HttpPut]
    [PlatformUser]
    public Task<Application.Features.Platform.Email.EmailSettingsDto> Save(
        Application.Features.Platform.Email.SaveEmailSettingsRequest request,
        CancellationToken cancellationToken) => email.SaveAsync(request, cancellationToken);

    /// <summary>Sends a real message. Where it lands is where you look to see whether it worked.</summary>
    [HttpPost("test")]
    [PlatformUser]
    public Task<Application.Features.Platform.Email.EmailCheckDto> Test(
        Application.Features.Platform.Email.SendTestEmailRequest request,
        CancellationToken cancellationToken) => email.TestAsync(request, cancellationToken);

    [HttpPost("enable")]
    [PlatformUser]
    public Task<Application.Features.Platform.Email.EmailSettingsDto> Enable(CancellationToken cancellationToken) =>
        email.SetEnabledAsync(true, cancellationToken);

    [HttpPost("disable")]
    [PlatformUser]
    public Task<Application.Features.Platform.Email.EmailSettingsDto> Disable(CancellationToken cancellationToken) =>
        email.SetEnabledAsync(false, cancellationToken);
}

/// <summary>Clinics and their payments (docs/21 §4).</summary>
[ApiController]
[Route("api/platform/clinics")]
public sealed class PlatformClinicsController(
    ClinicService clinics,
    SubscriptionService subscriptions,
    Application.Features.Platform.Payments.BankTransferService transfers) : ControllerBase
{
    /// <summary>What the clinic has asked for, and Medzivo's answers.</summary>
    [HttpGet("{id:int}/plan-requests")]
    [PlatformUser]
    public Task<IReadOnlyList<PlanRequestDto>> PlanRequests(int id, CancellationToken cancellationToken) =>
        subscriptions.ForClinicAsync(id, cancellationToken);

    /// <summary>Yes: the clinic moves to the plan it asked for. What it pays is still a payment you record.</summary>
    [HttpPost("{id:int}/plan-requests/{requestId:long}/approve")]
    [PlatformUser]
    public Task<PlanRequestDto> ApprovePlanRequest(int id, long requestId, ApprovePlanRequest request, CancellationToken cancellationToken) =>
        subscriptions.ApproveAsync(id, requestId, request, cancellationToken);

    /// <summary>What this clinic says it has sent by transfer, and what became of each.</summary>
    [HttpGet("{id:int}/transfers")]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Platform.Payments.PaymentClaimDto>> Transfers(int id, CancellationToken cancellationToken) =>
        transfers.ForClinicAsync(id, cancellationToken);

    /// <summary>The slip the clinic uploaded, read out of wherever that clinic keeps its files.</summary>
    [HttpGet("{id:int}/transfers/{claimId:long}/slip")]
    [PlatformUser]
    public async Task<FileContentResult> TransferSlip(int id, long claimId, CancellationToken cancellationToken)
    {
        var proof = await transfers.ProofAsync(id, claimId, cancellationToken);
        Response.Headers.CacheControl = "private, no-store";
        return File(proof.Content, proof.ContentType, proof.FileName);
    }

    /// <summary>The money was there: the transfer becomes a payment, and the clinic moves to what it paid for.</summary>
    [HttpPost("{id:int}/transfers/{claimId:long}/accept")]
    [PlatformUser]
    public Task<Application.Features.Platform.Payments.PaymentClaimDto> AcceptTransfer(
        int id,
        long claimId,
        ApprovePlanRequest request,
        CancellationToken cancellationToken) => transfers.AcceptAsync(id, claimId, request.Note, cancellationToken);

    /// <summary>It was not there, or not what the clinic says. The reason goes back to the clinic.</summary>
    [HttpPost("{id:int}/transfers/{claimId:long}/refuse")]
    [PlatformUser]
    public Task<Application.Features.Platform.Payments.PaymentClaimDto> RefuseTransfer(
        int id,
        long claimId,
        ReasonRequest request,
        CancellationToken cancellationToken) => transfers.RefuseAsync(id, claimId, request.Reason, cancellationToken);

    [HttpPost("{id:int}/plan-requests/{requestId:long}/refuse")]
    [PlatformUser]
    public Task<PlanRequestDto> RefusePlanRequest(int id, long requestId, ReasonRequest request, CancellationToken cancellationToken) =>
        subscriptions.RefuseAsync(id, requestId, request.Reason, cancellationToken);

    [HttpGet]
    [PlatformUser]
    public Task<ClinicPage> List([FromQuery] string? search, [FromQuery] ClinicStatus? status, [FromQuery] int? planId, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken cancellationToken = default) =>
        clinics.ListAsync(search, status, planId, page, pageSize, cancellationToken);

    [HttpGet("check-code")]
    [PlatformUser]
    public Task<CodeCheck> CheckCode([FromQuery] string? code, CancellationToken cancellationToken) => clinics.CheckCodeAsync(code, cancellationToken);

    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> Create(NewClinicRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await clinics.CreateAsync(request, cancellationToken));

    [HttpGet("{id:int}")]
    [PlatformUser]
    public Task<ClinicDto> Get(int id, CancellationToken cancellationToken) => clinics.GetAsync(id, cancellationToken);

    [HttpPut("{id:int}")]
    [PlatformUser]
    public Task<ClinicDto> Update(int id, UpdateClinicRequest request, CancellationToken cancellationToken) => clinics.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/suspend")]
    [PlatformUser]
    public Task<ClinicDto> Suspend(int id, ReasonRequest request, CancellationToken cancellationToken) => clinics.SuspendAsync(id, request.Reason, cancellationToken);

    [HttpPost("{id:int}/resume")]
    [PlatformUser]
    public Task<ClinicDto> Resume(int id, CancellationToken cancellationToken) => clinics.ResumeAsync(id, cancellationToken);

    [HttpPost("{id:int}/cancel")]
    [PlatformUser]
    public Task<ClinicDto> Cancel(int id, ReasonRequest request, CancellationToken cancellationToken) => clinics.CancelAsync(id, request.Reason, cancellationToken);

    [HttpPost("{id:int}/extend-trial")]
    [PlatformUser]
    public Task<ClinicDto> ExtendTrial(int id, ExtendTrialRequest request, CancellationToken cancellationToken) => clinics.ExtendTrialAsync(id, request.Days, cancellationToken);

    [HttpPost("{id:int}/reset-admin-password")]
    [PlatformUser]
    public Task<ClinicAdminPasswordReset> ResetAdminPassword(int id, CancellationToken cancellationToken) => clinics.ResetAdminPasswordAsync(id, cancellationToken);

    [HttpGet("{id:int}/support-sessions")]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Identity.SupportSessionDto>> SupportSessions(int id, CancellationToken cancellationToken) =>
        clinics.SupportSessionsAsync(id, cancellationToken);

    /// <summary>Starts a MediCore Support visit (docs/27): the answer's link is the only way in, once, for two minutes.</summary>
    [HttpPost("{id:int}/support-sessions")]
    [PlatformUser]
    public async Task<ObjectResult> StartSupportSession(int id, SupportSessionRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await clinics.StartSupportSessionAsync(id, request.Reason, cancellationToken));

    [HttpPost("{id:int}/support-sessions/{sessionId:long}/end")]
    [PlatformUser]
    public Task<Application.Features.Identity.SupportSessionDto> EndSupportSession(int id, long sessionId, CancellationToken cancellationToken) =>
        clinics.EndSupportSessionAsync(id, sessionId, cancellationToken);

    [HttpGet("{id:int}/usage")]
    [PlatformUser]
    public Task<ClinicUsageDto> Usage(int id, CancellationToken cancellationToken) => clinics.UsageAsync(id, cancellationToken);

    [HttpGet("{id:int}/activity")]
    [PlatformUser]
    public Task<IReadOnlyList<AuditEntryDto>> Activity(int id, CancellationToken cancellationToken) => clinics.ActivityAsync(id, cancellationToken);

    [HttpGet("{id:int}/payments")]
    [PlatformUser]
    public Task<IReadOnlyList<PaymentDto>> Payments(int id, CancellationToken cancellationToken) => clinics.PaymentsAsync(id, cancellationToken);

    [HttpPost("{id:int}/payments")]
    [PlatformUser]
    public async Task<ObjectResult> RecordPayment(int id, RecordPaymentRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await clinics.RecordPaymentAsync(id, request, cancellationToken));

    [HttpPost("{id:int}/payments/{paymentId:int}/void")]
    [PlatformUser]
    public Task<PaymentResult> VoidPayment(int id, int paymentId, ReasonRequest request, CancellationToken cancellationToken) =>
        clinics.VoidPaymentAsync(id, paymentId, request.Reason, cancellationToken);
}

/// <summary>Plans (docs/21 §5).</summary>
[ApiController]
[Route("api/platform/plans")]
public sealed class PlatformPlansController(PlanService plans) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<PlanDto>> List(CancellationToken cancellationToken) => plans.ListAsync(cancellationToken);

    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> Create(PlanRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await plans.CreateAsync(request, cancellationToken));

    [HttpPut("{id:int}")]
    [PlatformUser]
    public Task<PlanDto> Update(int id, PlanRequest request, CancellationToken cancellationToken) => plans.UpdateAsync(id, request, cancellationToken);
}

/// <summary>Platform users (docs/21 §6).</summary>
[ApiController]
[Route("api/platform/users")]
public sealed class PlatformUsersController(PlatformUserService users) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<PlatformUserDto>> List(CancellationToken cancellationToken) => users.ListAsync(cancellationToken);

    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> Create(NewPlatformUserRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await users.CreateAsync(request, cancellationToken));

    [HttpPost("{id:int}/deactivate")]
    [PlatformUser]
    public Task<PlatformUserDto> Deactivate(int id, CancellationToken cancellationToken) => users.DeactivateAsync(id, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [PlatformUser]
    public Task<PlatformUserDto> Activate(int id, CancellationToken cancellationToken) => users.ActivateAsync(id, cancellationToken);

    [HttpPost("{id:int}/reset-password")]
    [PlatformUser]
    public Task<PlatformUserWithPassword> ResetPassword(int id, CancellationToken cancellationToken) => users.ResetPasswordAsync(id, cancellationToken);

    [HttpPost("{id:int}/reset-authenticator")]
    [PlatformUser]
    public Task<PlatformUserDto> ResetAuthenticator(int id, CancellationToken cancellationToken) => users.ResetAuthenticatorAsync(id, cancellationToken);
}

/// <summary>The dashboard, the activity log and the settings (docs/21 §3, §7).</summary>
[ApiController]
[Route("api/platform")]
public sealed class PlatformOverviewController(PlatformOverviewService overview) : ControllerBase
{
    [HttpGet("dashboard")]
    [PlatformUser]
    public Task<PlatformDashboardDto> Dashboard(CancellationToken cancellationToken) => overview.DashboardAsync(cancellationToken);

    [HttpGet("activity")]
    [PlatformUser]
    public Task<AuditPage> Activity([FromQuery] int? clinicId, [FromQuery] string? action, [FromQuery] int page = 1, [FromQuery] int pageSize = 50, CancellationToken cancellationToken = default) =>
        overview.ActivityAsync(clinicId, action, page, pageSize, cancellationToken);

    [HttpGet("settings")]
    [PlatformUser]
    public Task<PlatformSettingsDto> Settings(CancellationToken cancellationToken) => overview.SettingsAsync(cancellationToken);

    [HttpPut("settings")]
    [PlatformUser]
    public Task<PlatformSettingsDto> UpdateSettings(PlatformSettingsDto request, CancellationToken cancellationToken) => overview.UpdateSettingsAsync(request, cancellationToken);
}

/// <summary>
/// Backups of the estate (docs/25 §6): the schedule, the destinations and connecting them, each
/// run, "Back up now", and downloading a file. Two routes are anonymous and prove themselves: the
/// sign-in coming back from Google or Microsoft carries a single-use state, and a download link is
/// sealed to one file for five minutes.
/// </summary>
[ApiController]
[Route("api/platform/backups")]
public sealed class PlatformBackupsController(Application.Features.Platform.Backups.BackupService backups) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupOverviewDto> Get(CancellationToken cancellationToken) => backups.GetAsync(cancellationToken);

    [HttpPut("settings")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupOverviewDto> SaveSettings(Application.Features.Platform.Backups.SaveBackupSettingsRequest request, CancellationToken cancellationToken) =>
        backups.SaveSettingsAsync(request, cancellationToken);

    /// <summary>"Back up now": queued for the backup job, which takes it within a minute.</summary>
    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> BackUpNow([FromBody] Application.Features.Platform.Backups.BackupNowRequest? request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status202Accepted, await backups.BackUpNowAsync(request ?? new(null), cancellationToken));

    [HttpGet("runs/{id:long}")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupRunDto> Run(long id, CancellationToken cancellationToken) => backups.GetRunAsync(id, cancellationToken);

    [HttpPost("destinations")]
    [PlatformUser]
    public async Task<ObjectResult> CreateDestination(Application.Features.Platform.Backups.SaveBackupDestinationRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await backups.CreateDestinationAsync(request, cancellationToken));

    [HttpPut("destinations/{id:int}")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupDestinationDto> UpdateDestination(int id, Application.Features.Platform.Backups.SaveBackupDestinationRequest request, CancellationToken cancellationToken) =>
        backups.UpdateDestinationAsync(id, request, cancellationToken);

    [HttpDelete("destinations/{id:int}")]
    [PlatformUser]
    public async Task<NoContentResult> DeleteDestination(int id, CancellationToken cancellationToken)
    {
        await backups.DeleteDestinationAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("destinations/{id:int}/test")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupTestResultDto> TestDestination(int id, CancellationToken cancellationToken) =>
        backups.TestDestinationAsync(id, cancellationToken);

    /// <summary>Where to send the operator to sign in to Google or Microsoft and approve access.</summary>
    [HttpPost("destinations/{id:int}/connect")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupConnectDto> Connect(int id, CancellationToken cancellationToken) =>
        backups.ConnectAsync(id, CallbackUri(), cancellationToken);

    [HttpPost("destinations/{id:int}/disconnect")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupDestinationDto> Disconnect(int id, CancellationToken cancellationToken) =>
        backups.DisconnectAsync(id, cancellationToken);

    /// <summary>
    /// Google or Microsoft sending the operator back. No portal session travels with a redirect, so
    /// this proves itself with the state it was sent with; whatever happens, it lands back on Backups.
    /// A failure travels as a code the portal words itself — never as text, which anyone could put
    /// in a link — and the provider's own answer goes to Activity.
    /// </summary>
    [HttpGet("oauth/callback")]
    [AllowAnonymous]
    public async Task<RedirectResult> Callback(
        [FromQuery] string? code,
        [FromQuery] string? state,
        [FromQuery] string? error,
        [FromQuery(Name = "error_description")] string? errorDescription,
        CancellationToken cancellationToken)
    {
        var (destinationId, problem) = await backups.CompleteConnectAsync(code, state, error, errorDescription, CallbackUri(), cancellationToken);
        var query = problem is null
            ? $"connected={destinationId}"
            : $"connectError={Uri.EscapeDataString(problem)}{(destinationId is { } id ? $"&destination={id}" : string.Empty)}";
        return Redirect($"/backups?{query}");
    }

    [HttpPost("items/{id:long}/download")]
    [PlatformUser]
    public Task<Application.Features.Platform.Backups.BackupDownloadDto> Download(long id, CancellationToken cancellationToken) =>
        backups.CreateDownloadAsync(id, $"{Request.PathBase}/api/platform/backups/download", cancellationToken);

    /// <summary>The file a sealed link names, streamed from its destination — never buffered here.</summary>
    [HttpGet("download/{link}")]
    [AllowAnonymous]
    public async Task<IActionResult> Stream(string link, CancellationToken cancellationToken)
    {
        if (link.Length > 2048 || await backups.OpenDownloadAsync(link, cancellationToken) is not { } file)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "private, no-store";
        Response.Headers.ContentDisposition = new System.Net.Http.Headers.ContentDispositionHeaderValue("attachment") { FileName = file.FileName }.ToString();
        if (file.Length is { } length)
        {
            Response.ContentLength = length;
        }

        return File(file.Content, "application/octet-stream", enableRangeProcessing: false);
    }

    /// <summary>The address Google and Microsoft send the operator back to — registered, exactly, with each app.</summary>
    private Uri CallbackUri() => new($"{Request.Scheme}://{Request.Host}{Request.PathBase}/api/platform/backups/oauth/callback");
}

/// <summary>
/// File storage (docs/26 §2): the buckets clinics' files — and by default the platform's backups — are
/// kept in. A connector is saved only once a file written where clinics' files go reads back.
/// </summary>
[ApiController]
[Route("api/platform/storage/connectors")]
public sealed class PlatformStorageController(Application.Features.Platform.Storage.StorageConnectorService storage) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Platform.Storage.StorageConnectorDto>> List(CancellationToken cancellationToken) => storage.ListAsync(cancellationToken);

    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> Create(Application.Features.Platform.Storage.SaveStorageConnectorRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await storage.CreateAsync(request, cancellationToken));

    [HttpPut("{id:int}")]
    [PlatformUser]
    public Task<Application.Features.Platform.Storage.StorageConnectorDto> Update(int id, Application.Features.Platform.Storage.SaveStorageConnectorRequest request, CancellationToken cancellationToken) =>
        storage.UpdateAsync(id, request, cancellationToken);

    [HttpDelete("{id:int}")]
    [PlatformUser]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await storage.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("{id:int}/test")]
    [PlatformUser]
    public Task<Application.Features.Platform.Storage.StorageTestResultDto> Test(int id, CancellationToken cancellationToken) => storage.TestAsync(id, cancellationToken);

    [HttpPost("{id:int}/default")]
    [PlatformUser]
    public Task<Application.Features.Platform.Storage.StorageConnectorDto> MakeDefault(int id, CancellationToken cancellationToken) => storage.MakeDefaultAsync(id, cancellationToken);

    [HttpPost("{id:int}/enable")]
    [PlatformUser]
    public Task<Application.Features.Platform.Storage.StorageConnectorDto> Enable(int id, CancellationToken cancellationToken) => storage.SetEnabledAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/disable")]
    [PlatformUser]
    public Task<Application.Features.Platform.Storage.StorageConnectorDto> Disable(int id, CancellationToken cancellationToken) => storage.SetEnabledAsync(id, false, cancellationToken);
}

/// <summary>Who has asked for a clinic on the website, and what became of each.</summary>
[ApiController]
[Route("api/platform/sign-ups")]
public sealed class PlatformSignUpsController(Application.Features.Platform.SignUps.SignUpService signUps) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Platform.SignUps.SignUpDto>> List(CancellationToken cancellationToken) =>
        signUps.ListAsync(cancellationToken);

    /// <summary>Turns one away: its link stops working, and the address it was holding is free again.</summary>
    [HttpPost("{id:long}/refuse")]
    [PlatformUser]
    public Task<Application.Features.Platform.SignUps.SignUpDto> Refuse(long id, ReasonRequest request, CancellationToken cancellationToken) =>
        signUps.RefuseAsync(id, request.Reason, cancellationToken);
}

/// <summary>What every clinic has asked Medzivo to move it to, still waiting.</summary>
[ApiController]
[Route("api/platform/plan-requests")]
public sealed class PlatformPlanRequestsController(SubscriptionService subscriptions) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<PlanRequestDto>> Waiting(CancellationToken cancellationToken) => subscriptions.WaitingAsync(cancellationToken);
}

/// <summary>
/// The transfers clinics say they have sent to Medzivo's own bank, still waiting to be checked
///. A claim is not money: accepting one is what records the payment.
/// </summary>
[ApiController]
[Route("api/platform/transfers")]
public sealed class PlatformTransfersController(Application.Features.Platform.Payments.BankTransferService transfers) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Platform.Payments.PaymentClaimDto>> Waiting(CancellationToken cancellationToken) =>
        transfers.WaitingAsync(cancellationToken);
}

/// <summary>The bank accounts clinics pay into: one at a time is shown to them.</summary>
[ApiController]
[Route("api/platform/receiving-accounts")]
public sealed class PlatformReceivingAccountsController(Application.Features.Platform.Payments.ReceivingAccountService accounts) : ControllerBase
{
    [HttpGet]
    [PlatformUser]
    public Task<IReadOnlyList<Application.Features.Platform.Payments.ReceivingAccountDto>> List(CancellationToken cancellationToken) => accounts.ListAsync(cancellationToken);

    [HttpPost]
    [PlatformUser]
    public async Task<ObjectResult> Create(Application.Features.Platform.Payments.SaveReceivingAccountRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await accounts.CreateAsync(request, cancellationToken));

    [HttpPut("{id:int}")]
    [PlatformUser]
    public Task<Application.Features.Platform.Payments.ReceivingAccountDto> Update(
        int id,
        Application.Features.Platform.Payments.SaveReceivingAccountRequest request,
        CancellationToken cancellationToken) => accounts.UpdateAsync(id, request, cancellationToken);

    [HttpDelete("{id:int}")]
    [PlatformUser]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await accounts.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("{id:int}/show")]
    [PlatformUser]
    public Task<Application.Features.Platform.Payments.ReceivingAccountDto> Show(int id, CancellationToken cancellationToken) => accounts.ShowAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/hide")]
    [PlatformUser]
    public Task<Application.Features.Platform.Payments.ReceivingAccountDto> Hide(int id, CancellationToken cancellationToken) => accounts.ShowAsync(id, false, cancellationToken);
}
