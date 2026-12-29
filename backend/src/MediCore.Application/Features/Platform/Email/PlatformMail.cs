using System.Net;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Platform;

namespace MediCore.Application.Features.Platform.Email;

/// <summary>
/// What Medzivo says, and to whom. Three messages, each in plain words: prove your
/// address, your clinic is ready, and Medzivo's own copy of a new sign-up.
///
/// <para>
/// Every message is written here rather than in the service that triggers it, so the words can be
/// read in one place — and so that nothing but this file has to think about HTML escaping.
/// </para>
/// </summary>
public sealed class PlatformMail(EmailService email, Microsoft.Extensions.Options.IOptions<PlatformOptions> platform) : IPlatformMail
{
    /// <summary>What this installation calls itself: medzivo.net live, something else in a test.</summary>
    private string Domain => platform.Value.BaseDomain;

    public async Task<bool> IsOnAsync(CancellationToken cancellationToken = default) =>
        (await email.SettingsAsync(cancellationToken)).IsUsable;

    public async Task<EmailResult> SendSignUpLinkAsync(SignUp signUp, string link, CancellationToken cancellationToken = default)
    {
        var name = Escape(signUp.ContactName);
        var safeLink = Escape(link);
        return await SendAsync(
            signUp.Email,
            "Finish setting up your Medzivo clinic",
            $"""
             <p>Hello {name},</p>
             <p>You asked for a Medzivo clinic at <strong>{Escape(signUp.Code)}.{Escape(Domain)}</strong> for {Escape(signUp.BusinessName)}.</p>
             <p>Open this link and the clinic is yours — nothing is created until you do:</p>
             <p><a href="{safeLink}">{safeLink}</a></p>
             <p>The link works once, and for two days. If you did not ask for this, ignore it: nothing has been created and nobody has your address.</p>
             """,
            $"""
             Hello {signUp.ContactName},

             You asked for a Medzivo clinic at {signUp.Code}.{Domain} for {signUp.BusinessName}.

             Open this link and the clinic is yours — nothing is created until you do:
             {link}

             The link works once, and for two days. If you did not ask for this, ignore it: nothing has been
             created and nobody has your address.
             """,
            cancellationToken);
    }

    public async Task<EmailResult> SendClinicReadyAsync(
        SignUp signUp,
        string address,
        string username,
        string oneTimePassword,
        CancellationToken cancellationToken = default) =>
        await SendAsync(
            signUp.Email,
            $"Your Medzivo clinic is ready — {signUp.BusinessName}",
            $"""
             <p>Hello {Escape(signUp.ContactName)},</p>
             <p>{Escape(signUp.BusinessName)} is set up and waiting for you at <a href="{Escape(address)}">{Escape(address)}</a>.</p>
             <p>Sign in with:</p>
             <ul>
               <li>Username: <strong>{Escape(username)}</strong></li>
               <li>One-time password: <strong>{Escape(oneTimePassword)}</strong></li>
             </ul>
             <p>You will be asked to replace that password the first time you sign in. Nobody at Medzivo can read the one you choose.</p>
             <p>Your trial has started. Nothing is charged, and no card is needed — Settings &rarr; Subscription says when it ends and what to do then.</p>
             """,
            $"""
             Hello {signUp.ContactName},

             {signUp.BusinessName} is set up and waiting for you at {address}.

             Sign in with:
               Username: {username}
               One-time password: {oneTimePassword}

             You will be asked to replace that password the first time you sign in. Nobody at Medzivo can
             read the one you choose.

             Your trial has started. Nothing is charged, and no card is needed — Settings > Subscription
             says when it ends and what to do then.
             """,
            cancellationToken);

    public async Task<EmailResult> SendNewClinicNoticeAsync(SignUp signUp, string address, CancellationToken cancellationToken = default)
    {
        var settings = await email.SettingsAsync(cancellationToken);
        if (!settings.IsUsable || settings.NoticeAddress is not { } to)
        {
            return new EmailResult(false, "Email is not switched on.");
        }

        return await email.SendAsync(settings, new EmailMessage(
            to,
            $"New Medzivo clinic: {signUp.BusinessName}",
            $"""
             <p>{Escape(signUp.BusinessName)} signed up and proved its address.</p>
             <ul>
               <li>Clinic: <a href="{Escape(address)}">{Escape(address)}</a></li>
               <li>Who: {Escape(signUp.ContactName)} &lt;{Escape(signUp.Email)}&gt;{(signUp.Phone is null ? "" : $", {Escape(signUp.Phone)}")}</li>
               <li>Asked at: {Escape(signUp.AskedAt.ToString("u"))}</li>
             </ul>
             """,
            $"""
             {signUp.BusinessName} signed up and proved its address.

             Clinic:  {address}
             Who:   {signUp.ContactName} <{signUp.Email}>{(signUp.Phone is null ? "" : $", {signUp.Phone}")}
             Asked: {signUp.AskedAt:u}
             """),
            cancellationToken);
    }

    private async Task<EmailResult> SendAsync(string to, string subject, string html, string text, CancellationToken cancellationToken)
    {
        var settings = await email.SettingsAsync(cancellationToken);
        return settings.IsUsable
            ? await email.SendAsync(settings, new EmailMessage(to, subject, html, text), cancellationToken)
            : new EmailResult(false, "Email is not switched on.");
    }

    /// <summary>Everything a person typed goes through here before it meets an angle bracket.</summary>
    private static string Escape(string value) => WebUtility.HtmlEncode(value);
}
