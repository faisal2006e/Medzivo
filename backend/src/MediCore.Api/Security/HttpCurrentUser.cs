using System.Globalization;
using MediCore.Application.Common.Abstractions;
using MediCore.Infrastructure.Identity;

namespace MediCore.Api.Security;

/// <summary>
/// The caller, read from the validated access token of the current request. With many clinics
/// (docs/20 §4) the token must belong to this scope's clinic: a platform user's token — which has
/// no clinic — never counts as one of a clinic's users, not even while the portal creates a clinic.
/// </summary>
public sealed class HttpCurrentUser(IHttpContextAccessor accessor, ITenantContext tenant) : ICurrentUser
{
    private HttpContext? Http => accessor.HttpContext;

    private bool IsClinicUser =>
        Http?.User.Identity is { IsAuthenticated: true, AuthenticationType: not PortalAuthHandler.SchemeName }
        && (!tenant.IsMultiTenant || (tenant.Clinic is { } clinic && string.Equals(Http.User.FindFirst(PlatformClaims.Clinic)?.Value, clinic.Code, StringComparison.Ordinal)));

    public int? UserId =>
        IsClinicUser && Http!.User.FindFirst(MediCoreClaims.Subject)?.Value is { } sub && int.TryParse(sub, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id)
            ? id
            : null;

    /// <summary>The account's username — or, on a MediCore Support visit, who from MediCore is on it (docs/27), so the audit log names them.</summary>
    public string? UserName =>
        !IsClinicUser ? null
        : Http!.User.FindFirst(MediCoreClaims.SupportStaff)?.Value is { Length: > 0 } staff ? Application.Features.Identity.SupportAccount.AuditName(staff)
        : Http.User.FindFirst(MediCoreClaims.Name)?.Value;

    public long? SupportSessionId =>
        IsClinicUser && Http!.User.FindFirst(MediCoreClaims.SupportSession)?.Value is { } value && long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id)
            ? id
            : null;

    public bool IsAuthenticated => IsClinicUser;

    public string? IpAddress => Http?.Connection.RemoteIpAddress?.ToString();

    public string? UserAgent => Http?.Request.Headers.UserAgent.ToString() is { Length: > 0 } agent ? agent : null;

    public string? CorrelationId => Http?.TraceIdentifier;
}

/// <summary>The platform user of the current request: from a token of the admin portal's audience only.</summary>
public sealed class HttpCurrentPlatformUser(IHttpContextAccessor accessor) : Application.Features.Platform.ICurrentPlatformUser
{
    private HttpContext? Http => accessor.HttpContext;

    private bool IsPlatformUser => Http?.User.Identity?.IsAuthenticated == true && Http.User.FindFirst(PlatformClaims.Email) is not null && Http.User.FindFirst(PlatformClaims.Clinic) is null;

    public int? UserId =>
        IsPlatformUser && Http!.User.FindFirst(PlatformClaims.Subject)?.Value is { } sub && int.TryParse(sub, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id)
            ? id
            : null;

    public string? Email => IsPlatformUser ? Http!.User.FindFirst(PlatformClaims.Email)?.Value : null;

    public string? IpAddress => Http?.Connection.RemoteIpAddress?.ToString();
}
