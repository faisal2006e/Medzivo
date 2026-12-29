using MediCore.Domain.Common;

namespace MediCore.Domain.Platform;

/// <summary>How the connection to the mail server is protected.</summary>
public enum MailSecurity : byte
{
    /// <summary>STARTTLS on the usual submission port, 587 — what most providers want.</summary>
    StartTls = 1,

    /// <summary>TLS from the first byte, on 465 — what Gmail, Zoho and others offer instead.</summary>
    Tls = 2,

    /// <summary>Nothing. Only ever sane for a relay on the same machine.</summary>
    None = 3,
}

/// <summary>
/// The mailbox MediCore sends from (docs/29): one SMTP account, kept the way the payment connectors
/// keep theirs — the password encrypted, a test before it is switched on, and a switch.
///
/// <para>
/// <b>Off is a working state.</b> With email off, nothing that would have been emailed is lost: a
/// sign-up still waits in the portal, and the pages that would have said "we have emailed you" say
/// what to do instead. MediCore never sends from an address it has not been given.
/// </para>
/// </summary>
public class EmailSettings : Entity<int>, IHasRowVersion
{
    public const int HostMaxLength = 200;
    public const int AddressMaxLength = 256;
    public const int NameMaxLength = 100;
    public const int ProtectedMaxLength = 4096;
    public const int MessageMaxLength = 500;

    private EmailSettings()
    {
    }

    public EmailSettings(DateTime now)
    {
        Security = MailSecurity.StartTls;
        Port = 587;
        CreatedAt = now;
        UpdatedAt = now;
    }

    public string? Host { get; private set; }
    public int Port { get; private set; }
    public MailSecurity Security { get; private set; }

    /// <summary>The account that signs in to the server; often the from-address itself.</summary>
    public string? Username { get; private set; }

    /// <summary>Encrypted, and never given back out.</summary>
    [Sensitive]
    public string? PasswordProtected { get; private set; }

    /// <summary>Who the clinic sees it from: <c>MediCore</c> &lt;hello@medicore.local&gt;.</summary>
    public string? FromName { get; private set; }

    public string? FromAddress { get; private set; }

    /// <summary>Where MediCore's own copies go — a new sign-up, say. Its own from-address when empty.</summary>
    public string? AdminAddress { get; private set; }

    public bool IsEnabled { get; private set; }

    public DateTime CreatedAt { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    /// <summary>The last time a test was sent, and what the server said.</summary>
    public DateTime? CheckedAt { get; private set; }

    public bool? CheckPassed { get; private set; }
    public string? CheckMessage { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    /// <summary>Everything a message needs: a server to hand it to, and an address to come from.</summary>
    public bool IsComplete =>
        !string.IsNullOrWhiteSpace(Host) && Port is > 0 and <= 65535 && !string.IsNullOrWhiteSpace(FromAddress);

    public bool IsUsable => IsEnabled && IsComplete;

    /// <summary>Where MediCore's own copies go.</summary>
    public string? NoticeAddress => string.IsNullOrWhiteSpace(AdminAddress) ? FromAddress : AdminAddress;

    public void Set(
        string? host,
        int port,
        MailSecurity security,
        string? username,
        string? passwordProtected,
        string? fromName,
        string? fromAddress,
        string? adminAddress,
        DateTime now)
    {
        var changed = Host != Text(host, HostMaxLength)
            || Port != port
            || Security != security
            || Username != Text(username, AddressMaxLength)
            || FromAddress != Text(fromAddress, AddressMaxLength)
            || (passwordProtected is not null && passwordProtected != PasswordProtected);

        Host = Text(host, HostMaxLength);
        Port = port;
        Security = security;
        Username = Text(username, AddressMaxLength);
        FromName = Text(fromName, NameMaxLength);
        FromAddress = Text(fromAddress, AddressMaxLength);
        AdminAddress = Text(adminAddress, AddressMaxLength);
        if (passwordProtected is not null)
        {
            PasswordProtected = passwordProtected;
        }

        if (changed)
        {
            // What the last test proved was about the old settings.
            CheckedAt = null;
            CheckPassed = null;
            CheckMessage = null;
            IsEnabled = false;
        }

        UpdatedAt = now;
    }

    /// <summary>MediCore starts sending. Only after a test has actually arrived somewhere.</summary>
    public void Enable(DateTime now)
    {
        if (!IsComplete)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Fill in the server, the port and the address to send from.");
        }

        if (CheckPassed != true)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Send a test message before switching email on.");
        }

        IsEnabled = true;
        UpdatedAt = now;
    }

    public void Disable(DateTime now)
    {
        IsEnabled = false;
        UpdatedAt = now;
    }

    public void Checked(bool passed, string message, DateTime now)
    {
        CheckedAt = now;
        CheckPassed = passed;
        CheckMessage = Truncate(message.Trim(), MessageMaxLength);
        if (!passed)
        {
            // A mailbox that stopped working stops being used, rather than swallowing every message.
            IsEnabled = false;
        }

        UpdatedAt = now;
    }

    private static string? Text(string? value, int max) =>
        string.IsNullOrWhiteSpace(value) ? null : Truncate(value.Trim(), max);

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
}
