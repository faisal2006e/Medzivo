using MediCore.Api.Authorization;
using MediCore.Api.Security;
using MediCore.Api.Tenancy;
using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MediCore.Api.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController(AuthService auth, LoginThrottle throttle, Application.Common.Abstractions.ITenantContext tenant) : ControllerBase
{
    [HttpPost("login")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<SessionDto> Login(LoginRequest request, CancellationToken cancellationToken)
    {
        throttle.EnsureAllowed(HttpContext.Connection.RemoteIpAddress?.ToString(), request.Username ?? string.Empty, tenant.Scope);
        var result = await auth.LoginAsync(request, cancellationToken);
        RefreshCookie.Write(Response, result.RefreshToken.Token, result.RefreshToken.ExpiresAt);
        return result.Session;
    }

    [HttpPost("refresh")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<SessionDto> Refresh(CancellationToken cancellationToken)
    {
        try
        {
            var result = await auth.RefreshAsync(RefreshCookie.Read(Request), cancellationToken);
            RefreshCookie.Write(Response, result.RefreshToken.Token, result.RefreshToken.ExpiresAt);
            return result.Session;
        }
        catch (AuthenticationFailedException)
        {
            // A dead cookie is removed so the browser stops presenting it.
            RefreshCookie.Clear(Response);
            throw;
        }
    }

    /// <summary>
    /// Opens a MediCore Support visit from the link the admin portal gave (docs/27). Throttled like a
    /// sign-in, per address: the code is 256 random bits, but nobody gets to guess at it quickly.
    /// </summary>
    [HttpPost("support")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<SessionDto> Support(SupportEnterRequest request, CancellationToken cancellationToken)
    {
        throttle.EnsureAllowed(HttpContext.Connection.RemoteIpAddress?.ToString(), "support-link", tenant.Scope);
        var result = await auth.EnterSupportAsync(request, cancellationToken);
        RefreshCookie.Write(Response, result.RefreshToken.Token, result.RefreshToken.ExpiresAt);
        return result.Session;
    }

    /// <summary>Anonymous on purpose: a user whose access token expired must still be able to sign out.</summary>
    [HttpPost("logout")]
    [AllowAnonymous]
    [AllowedWhenReadOnly]
    public async Task<NoContentResult> Logout(CancellationToken cancellationToken)
    {
        await auth.LogoutAsync(RefreshCookie.Read(Request), cancellationToken);
        RefreshCookie.Clear(Response);
        return NoContent();
    }

    [HttpGet("me")]
    [Authenticated]
    public Task<MeDto> Me(CancellationToken cancellationToken) => auth.GetMeAsync(cancellationToken);

    [HttpPost("change-password")]
    [Authenticated]
    [AllowedWhenReadOnly]
    public async Task<SessionDto> ChangePassword(ChangePasswordRequest request, CancellationToken cancellationToken)
    {
        var result = await auth.ChangePasswordAsync(request, cancellationToken);
        RefreshCookie.Write(Response, result.RefreshToken.Token, result.RefreshToken.ExpiresAt);
        return result.Session;
    }

    /// <summary>A new authenticator to scan. It takes over once its first code is entered.</summary>
    [HttpPost("mfa/setup")]
    [Authenticated]
    [AllowedWhenReadOnly]
    public Task<MfaSetupDto> SetUpMfa(CancellationToken cancellationToken) => auth.OfferAuthenticatorAsync(cancellationToken);

    [HttpPost("mfa/enable")]
    [Authenticated]
    [AllowedWhenReadOnly]
    public async Task<MeDto> EnableMfa(MfaCodeRequest request, CancellationToken cancellationToken)
    {
        await auth.EnableAuthenticatorAsync(request.Code, cancellationToken);
        return await auth.GetMeAsync(cancellationToken);
    }

    [HttpPost("mfa/remove")]
    [Authenticated]
    [AllowedWhenReadOnly]
    public async Task<NoContentResult> RemoveMfa(MfaRemoveRequest request, CancellationToken cancellationToken)
    {
        await auth.RemoveAuthenticatorAsync(request.Password, cancellationToken);
        RefreshCookie.Clear(Response);
        return NoContent();
    }
}
