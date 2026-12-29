using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using MediCore.Application.Features.Portal;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace MediCore.Api.Security;

/// <summary>
/// The patient portal's sign-in: a random token in an HttpOnly cookie that only the portal's own
/// endpoints are sent, looked up on every request. It is no clinic user's token, and no clinic
/// endpoint accepts it.
/// </summary>
public sealed class PortalAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, PortalService portal)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Portal";
    public const string PatientClaim = "portal_patient";
    public const string AccountClaim = "portal_account";
    public const string MustChangeClaim = "portal_must_change";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (PortalCookie.Read(Request) is not { Length: > 0 and <= 200 } token)
        {
            return AuthenticateResult.NoResult();
        }

        if (await portal.FindSessionAsync(token, Context.RequestAborted) is not { } session)
        {
            return AuthenticateResult.Fail("The session is no longer valid.");
        }

        List<Claim> claims =
        [
            new(PatientClaim, session.PatientId.ToString(CultureInfo.InvariantCulture)),
            new(AccountClaim, session.AccountId.ToString(CultureInfo.InvariantCulture)),
        ];
        if (session.MustChangePassword)
        {
            claims.Add(new Claim(MustChangeClaim, "1"));
        }

        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(new ClaimsIdentity(claims, SchemeName)), SchemeName));
    }
}

public sealed class HttpCurrentPatient(IHttpContextAccessor accessor) : ICurrentPatient
{
    public int? PatientId => Claim(PortalAuthHandler.PatientClaim);

    public int? AccountId => Claim(PortalAuthHandler.AccountClaim);

    private int? Claim(string type) =>
        accessor.HttpContext?.User is { Identity: { IsAuthenticated: true, AuthenticationType: PortalAuthHandler.SchemeName } } user
        && int.TryParse(user.FindFirst(type)?.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : null;
}

internal static class PortalCookie
{
    public const string Name = "medicore_portal";
    public const string Path = "/api/portal";

    public static string? Read(HttpRequest request) => request.Cookies[Name];

    public static void Write(HttpResponse response, string token, DateTime expiresAt) => response.Cookies.Append(Name, token, Options(new DateTimeOffset(expiresAt, TimeSpan.Zero)));

    public static void Clear(HttpResponse response) => response.Cookies.Delete(Name, Options(null));

    private static CookieOptions Options(DateTimeOffset? expires) =>
        new() { HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = Path, Expires = expires, IsEssential = true };
}
