using MediCore.Domain.Platform;

namespace MediCore.Application.Common.Abstractions;

/// <summary>A mailbox to send through, decrypted for the moment it is used.</summary>
public sealed record MailAccount(
    string Host,
    int Port,
    MailSecurity Security,
    string? Username,
    string? Password,
    string? FromName,
    string FromAddress);

/// <summary>A file that travels with a message — a report's rows as a spreadsheet.</summary>
public sealed record EmailAttachment(string FileName, byte[] Content, string ContentType);

/// <summary>
/// One message. Plain text beside the HTML, because some people read mail that way.
///
/// <para>
/// <paramref name="To"/> may hold several addresses separated by commas, in which case every one of
/// them sees the others — which is what a "To" line means. <paramref name="Bcc"/> never appears in
/// the message at all; that is the whole point of it.
/// </para>
/// </summary>
public sealed record EmailMessage(
    string To,
    string Subject,
    string Html,
    string Text,
    IReadOnlyList<EmailAttachment>? Attachments = null,
    IReadOnlyList<string>? Cc = null,
    IReadOnlyList<string>? Bcc = null);

/// <summary>What the mail server said.</summary>
public sealed record EmailResult(bool Sent, string Message);

/// <summary>
/// Handing a message to a mail server (docs/29 §1). MediCore keeps no queue: a message either goes
/// now or is reported as not having gone — nothing waits in a table pretending to have been sent.
/// </summary>
public interface IEmailSender
{
    /// <summary>Sends it. A refusal is an answer, not an exception.</summary>
    Task<EmailResult> SendAsync(MailAccount account, EmailMessage message, CancellationToken cancellationToken = default);
}

/// <summary>The mailbox's password, encrypted the same way the payment connectors' keys are.</summary>
public interface IEmailSecrets
{
    string Protect(string secret);

    /// <summary>Decrypts; throws <see cref="EmailSecretUnreadableException"/> when the signing key has changed.</summary>
    string Unprotect(string protectedSecret);
}

public sealed class EmailSecretUnreadableException(string message, Exception inner) : Exception(message, inner);

/// <summary>
/// What Medzivo sends, as the rest of the platform asks for it: the services say what
/// happened, and this decides whether there is a mailbox to say it through, and in what words.
/// </summary>
public interface IPlatformMail
{
    /// <summary>Whether a mailbox is set up and switched on. False means every Send below does nothing.</summary>
    Task<bool> IsOnAsync(CancellationToken cancellationToken = default);

    /// <summary>"Prove this address" — the link that turns a sign-up into a clinic.</summary>
    Task<EmailResult> SendSignUpLinkAsync(SignUp signUp, string link, CancellationToken cancellationToken = default);

    /// <summary>"Your clinic is ready" — the address, the username and the one-time password.</summary>
    Task<EmailResult> SendClinicReadyAsync(SignUp signUp, string address, string username, string oneTimePassword, CancellationToken cancellationToken = default);

    /// <summary>Medzivo's own copy: somebody signed up.</summary>
    Task<EmailResult> SendNewClinicNoticeAsync(SignUp signUp, string address, CancellationToken cancellationToken = default);
}
