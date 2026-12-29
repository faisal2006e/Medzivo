using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Identity;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Options;
using MimeKit;
using MimeKit.Text;

namespace MediCore.Infrastructure.Email;

/// <summary>
/// Handing a message to an SMTP server (docs/29 §1), over MailKit — which speaks both of the ways
/// mail servers offer TLS: STARTTLS on 587, and TLS from the first byte on 465.
///
/// <para>
/// Nothing is queued and nothing is retried here. A send either reaches the server now or comes back
/// with what the server said, so the page that asked can tell the truth to whoever is standing there.
/// </para>
/// </summary>
public sealed class SmtpEmailSender : IEmailSender
{
    /// <summary>A mail server that has not answered by now is not going to while someone waits.</summary>
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);

    public async Task<EmailResult> SendAsync(MailAccount account, EmailMessage message, CancellationToken cancellationToken = default)
    {
        var mail = new MimeMessage();
        mail.From.Add(new MailboxAddress(account.FromName ?? "Medzivo", account.FromAddress));

        // One address or several, separated by commas: a "To" line is a list, and everyone on it
        // sees the rest. CC is the same in the open; BCC is added here and never written down.
        if (!InternetAddressList.TryParse(message.To, out var to) || to.Count == 0)
        {
            return new EmailResult(false, $"{message.To} is not an address a mail server would accept.");
        }

        mail.To.AddRange(to);
        Add(mail.Cc, message.Cc);
        Add(mail.Bcc, message.Bcc);

        mail.Subject = message.Subject;
        var body = new BodyBuilder { HtmlBody = message.Html, TextBody = message.Text };
        foreach (var file in message.Attachments ?? [])
        {
            body.Attachments.Add(file.FileName, file.Content, ContentType.Parse(file.ContentType));
        }

        mail.Body = body.ToMessageBody();

        using var client = new SmtpClient { Timeout = (int)Patience.TotalMilliseconds };
        try
        {
            using var giveUp = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            giveUp.CancelAfter(Patience);
            await client.ConnectAsync(account.Host, account.Port, Security(account.Security), giveUp.Token);
            if (!string.IsNullOrWhiteSpace(account.Username))
            {
                await client.AuthenticateAsync(account.Username, account.Password ?? string.Empty, giveUp.Token);
            }

            var answer = await client.SendAsync(mail, giveUp.Token);
            await client.DisconnectAsync(quit: true, giveUp.Token);
            return new EmailResult(true, Said(answer, account));
        }
        catch (AuthenticationException ex)
        {
            return new EmailResult(false, $"{account.Host} did not accept the username and password: {ex.Message}");
        }
        catch (SmtpCommandException ex)
        {
            return new EmailResult(false, $"{account.Host} refused the message ({ex.StatusCode}): {ex.Message}");
        }
        // A name that does not resolve, a port nothing listens on, a certificate nobody signed:
        // all of it is "it did not go", and the message says which.
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            return new EmailResult(false, $"{account.Host}:{account.Port} could not be reached: {ex.Message}");
        }
    }

    /// <summary>
    /// Copies an address list onto the message. One that a mail server would not accept is left out
    /// rather than thrown: the addresses were checked when the schedule was saved, and a typo in one
    /// of them is no reason for the other nine people to miss the report.
    /// </summary>
    private static void Add(InternetAddressList list, IReadOnlyList<string>? addresses)
    {
        foreach (var address in addresses ?? [])
        {
            if (MailboxAddress.TryParse(address, out var parsed))
            {
                list.Add(parsed);
            }
        }
    }

    /// <summary>What the server said back, or a plain sentence when it said nothing in particular.</summary>
    private static string Said(string answer, MailAccount account) =>
        string.IsNullOrWhiteSpace(answer)
            ? $"Sent through {account.Host} as {account.FromAddress}."
            : $"Sent through {account.Host} as {account.FromAddress}. The server said: {answer.Trim()}";

    private static SecureSocketOptions Security(MailSecurity security) => security switch
    {
        MailSecurity.Tls => SecureSocketOptions.SslOnConnect,
        MailSecurity.None => SecureSocketOptions.None,
        _ => SecureSocketOptions.StartTls,
    };

}

/// <summary>
/// The mailbox's password, encrypted with AES-256-GCM under a key derived from the signing key with
/// a label of its own — the same way the payment connectors' and storage's secrets are kept.
/// </summary>
public sealed class EmailSecrets(IOptions<JwtOptions> jwtOptions) : IEmailSecrets
{
    private const int NonceSize = 12;
    private const int TagSize = 16;

    private readonly byte[] _key = HKDF.DeriveKey(
        HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-email-secrets-v1"));

    public string Protect(string secret)
    {
        var plain = Encoding.UTF8.GetBytes(secret);
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagSize];
        using (var aes = new AesGcm(_key, TagSize))
        {
            aes.Encrypt(nonce, plain, cipher, tag);
        }

        return Convert.ToBase64String([.. nonce, .. cipher, .. tag]);
    }

    public string Unprotect(string protectedSecret)
    {
        try
        {
            var all = Convert.FromBase64String(protectedSecret);
            if (all.Length < NonceSize + TagSize)
            {
                throw new CryptographicException("Too short.");
            }

            var plain = new byte[all.Length - NonceSize - TagSize];
            using (var aes = new AesGcm(_key, TagSize))
            {
                aes.Decrypt(all.AsSpan(0, NonceSize), all.AsSpan(NonceSize, plain.Length), all.AsSpan(all.Length - TagSize), plain);
            }

            return Encoding.UTF8.GetString(plain);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            throw new EmailSecretUnreadableException(
                "The mailbox's saved password cannot be read on this server — the signing key has changed since it was saved. Enter it again.",
                ex);
        }
    }
}
