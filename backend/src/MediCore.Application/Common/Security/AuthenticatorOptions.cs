using MediCore.Domain.Common;

namespace MediCore.Application.Common.Security;

/// <summary>
/// Whether this server signs people in with an authenticator app after the password, in the admin portal and in
/// every clinic. Switched off, the password alone signs in, nobody is asked to set one up, and the web app shows
/// nothing about it. What people set up and what each clinic chose stay saved, for when it is on again.
/// </summary>
public sealed class AuthenticatorOptions
{
    public const string Section = "Security:Authenticator";

    /// <summary>On unless the settings say otherwise: a missing line must not open the admin portal to a password alone.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>While it is off nobody changes an authenticator: a password alone must not be enough to take one away.</summary>
    public void EnsureEnabled()
    {
        if (!Enabled)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "The authenticator app is switched off on this server.");
        }
    }
}
