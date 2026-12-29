using MediCore.Domain.Common;
using MediCore.Domain.Platform;

namespace MediCore.Domain.Reports;

/// <summary>
/// The mailbox a clinic sends its own post from (docs/32 §6): one SMTP account, kept the way MediCore
/// keeps its own and the payment connectors keep theirs — the password encrypted, a test before it
/// is switched on, and a switch.
///
/// <para>
/// A clinic sends from <b>its own address</b> rather than through MediCore. A report full of a clinic's
/// takings should arrive from the clinic, to an accountant who recognises the sender; and one clinic's
/// mail cannot then spoil another's — or MediCore's — standing with the mail providers.
/// </para>
///
/// <para>
/// <b>Off is a working state.</b> With no mailbox, a schedule still runs and still says what it
/// would have sent; nothing waits in a queue pretending to have gone.
/// </para>
/// </summary>
public class ClinicMailbox : Entity<int>, IHasRowVersion
{
    public const int HostMaxLength = 200;
    public const int AddressMaxLength = 256;
    public const int NameMaxLength = 100;
    public const int ProtectedMaxLength = 4096;
    public const int MessageMaxLength = 500;

    private ClinicMailbox()
    {
    }

    public ClinicMailbox(DateTime now)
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

    /// <summary>Who a recipient sees it from: <c>Greenfield Stores</c> &lt;clinic@example.com&gt;.</summary>
    public string? FromName { get; private set; }

    public string? FromAddress { get; private set; }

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

    public void Set(
        string? host,
        int port,
        MailSecurity security,
        string? username,
        string? passwordProtected,
        string? fromName,
        string? fromAddress,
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

    /// <summary>The clinic starts sending. Only after a test has actually arrived somewhere.</summary>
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

/// <summary>How often a report goes out.</summary>
public enum ReportCadence : byte
{
    Daily = 1,
    Weekly = 2,
    Monthly = 3,
}

/// <summary>
/// Who a schedule's post goes to (docs/32 §6), as JSON lists of addresses.
///
/// <para>
/// <see cref="SeparateCopies"/> is the choice between the two things people mean by "send it to
/// these five": <b>one message</b> addressed to all of them, where the accountant can see that the
/// manager got it too and can reply to everybody — or <b>a copy each</b>, where nobody learns who
/// else is on the list. The first is what CC and BCC are for; the second is for a clinic that would
/// rather its figures went to each person privately. Neither is an accident, so it is asked.
/// </para>
/// </summary>
public sealed record ReportAudience(string Recipients, string? Cc, string? Bcc, bool SeparateCopies)
{
    public static ReportAudience To(string recipients) => new(recipients, null, null, false);
}

/// <summary>
/// A report that goes out by itself (docs/32 §6): which report, with what asked of it, how often,
/// and to whom.
///
/// <para>
/// <b>A schedule belongs to the person who made it and runs as them.</b> It is sent with their
/// permissions, not the clinic's — so it can never put into an inbox something its owner may not see,
/// and it stops working the day their role stops allowing it. That is also why the dates are kept as
/// a preset ("yesterday", "last month") rather than two fixed days: a schedule that sends the same
/// week for ever is worse than one that does not send at all.
/// </para>
/// </summary>
public class ReportSchedule : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int NameMaxLength = 100;
    public const int ReportIdMaxLength = 80;
    public const int RecipientsMaxLength = 1000;
    public const int ArgumentsMaxLength = 2000;
    public const int PresetMaxLength = 20;

    /// <summary>
    /// More than this, counting To, CC and BCC together, is a mailing list rather than a report a
    /// clinic sends itself — and a mailing list wants unsubscribing, which this is not.
    /// </summary>
    public const int MaxRecipients = 20;

    private ReportSchedule()
    {
    }

    public ReportSchedule(string name, string reportId, int ownerUserId, DateTime now)
    {
        Name = name.Trim();
        ReportId = reportId.Trim();
        OwnerUserId = ownerUserId;
        IsActive = true;
        CreatedAtUtc = now;
    }

    public string Name { get; private set; } = null!;

    /// <summary>A report in the catalogue: <c>sales-daily</c>, or <c>custom-7</c> for a built one.</summary>
    public string ReportId { get; private set; } = null!;

    /// <summary>Whose permissions it runs with, and whose name is on what it sends.</summary>
    public int OwnerUserId { get; private set; }

    public ReportCadence Cadence { get; private set; }

    /// <summary>In the clinic's own time zone, which is where "nine o'clock" means something.</summary>
    public TimeOnly TimeOfDay { get; private set; }

    /// <summary>Weekly: which day. Monday for anything else.</summary>
    public DayOfWeek DayOfWeek { get; private set; }

    /// <summary>Monthly: 1–28, so that every month has one.</summary>
    public int DayOfMonth { get; private set; } = 1;

    /// <summary>The run's fixed arguments as JSON (a location, a category); the dates are the preset.</summary>
    public string? Arguments { get; private set; }

    /// <summary>A date-range preset resolved afresh each time it runs: <c>yesterday</c>, <c>lastMonth</c>.</summary>
    public string? DatePreset { get; private set; }

    /// <summary>Who it goes to, as JSON: at most <see cref="MaxRecipients"/> addresses in all.</summary>
    public string Recipients { get; private set; } = "[]";

    /// <summary>Copied in, in the open, as JSON. Null when there is nobody.</summary>
    public string? Cc { get; private set; }

    /// <summary>Copied in without the others knowing, as JSON. Null when there is nobody.</summary>
    public string? Bcc { get; private set; }

    /// <summary>
    /// One message each, so that nobody sees who else is on the list. CC and BCC mean the opposite,
    /// so a schedule that uses them does not ask for this.
    /// </summary>
    public bool SeparateCopies { get; private set; }

    /// <summary>The designed email it goes out in (docs/33), or null for the clinic's default one.</summary>
    public int? EmailTemplateId { get; private set; }

    /// <summary>Whether the rows are attached as a file as well as written into the message.</summary>
    public bool AttachFile { get; private set; } = true;

    public bool IsActive { get; private set; }

    /// <summary>When it is next due, in UTC. The runner claims a run by moving this forward first.</summary>
    public DateTime NextRunUtc { get; private set; }

    public DateTime? LastRunUtc { get; private set; }

    public DateTime CreatedAtUtc { get; private set; }

    public bool IsDeleted { get; private set; }

    public DateTime? DeletedAt { get; private set; }

    public int? DeletedBy { get; private set; }

    public byte[] RowVersion { get; private set; } = [];

    public void Set(
        string name,
        string reportId,
        ReportCadence cadence,
        TimeOnly timeOfDay,
        DayOfWeek dayOfWeek,
        int dayOfMonth,
        string? arguments,
        string? datePreset,
        ReportAudience audience,
        int? emailTemplateId,
        bool attachFile,
        bool isActive)
    {
        if (dayOfMonth is < 1 or > 28)
        {
            throw ValidationFailedException.ForField("dayOfMonth", "A day from the 1st to the 28th, so that every month has one.");
        }

        Name = name.Trim();
        ReportId = reportId.Trim();
        Cadence = cadence;
        TimeOfDay = timeOfDay;
        DayOfWeek = dayOfWeek;
        DayOfMonth = dayOfMonth;
        Arguments = arguments;
        DatePreset = datePreset;
        Recipients = audience.Recipients;
        Cc = audience.Cc;
        Bcc = audience.Bcc;
        // A copy each and a CC are contradictory instructions; the addresses win, since somebody
        // typed them in on purpose.
        SeparateCopies = audience.SeparateCopies && audience.Cc is null && audience.Bcc is null;
        EmailTemplateId = emailTemplateId;
        AttachFile = attachFile;
        IsActive = isActive;
    }

    /// <summary>Taken by the runner before it does any work, so two nodes never send the same report.</summary>
    public void Claim(DateTime nextRunUtc, DateTime now)
    {
        LastRunUtc = now;
        NextRunUtc = nextRunUtc;
    }

    public void Due(DateTime nextRunUtc) => NextRunUtc = nextRunUtc;
}

/// <summary>What became of one run: the line the clinic reads when it asks "did it go?".</summary>
public enum DeliveryResult : byte
{
    Sent = 1,

    /// <summary>The report ran and had nothing in it; nothing was sent.</summary>
    Empty = 2,

    /// <summary>The report ran but the mail did not go, or there was no mailbox to send it from.</summary>
    Failed = 3,

    /// <summary>The report could not run at all — its owner, or their permissions, are gone.</summary>
    Refused = 4,
}

/// <summary>One run of a schedule, kept so that "did the accountant get it?" has an answer.</summary>
public class ReportDelivery : Entity<long>
{
    public const int DetailMaxLength = 500;
    public const int RecipientsMaxLength = 1000;

    private ReportDelivery()
    {
    }

    public ReportDelivery(
        int scheduleId,
        DateTime runAtUtc,
        DeliveryResult result,
        int rows,
        string recipients,
        string? detail,
        bool isTest = false)
    {
        ScheduleId = scheduleId;
        RunAtUtc = runAtUtc;
        Result = result;
        Rows = rows;
        Recipients = recipients;
        Detail = detail is null ? null : (detail.Length <= DetailMaxLength ? detail : detail[..DetailMaxLength]);
        IsTest = isTest;
    }

    public int ScheduleId { get; private set; }

    public DateTime RunAtUtc { get; private set; }

    public DeliveryResult Result { get; private set; }

    public int Rows { get; private set; }

    /// <summary>Everyone it was addressed to — To, CC and BCC alike, since this is the clinic's own log.</summary>
    public string Recipients { get; private set; } = "[]";

    public string? Detail { get; private set; }

    /// <summary>
    /// A run somebody asked for to see what arrives, rather than one the clock asked for. Kept in
    /// the same list so that "why did I get this twice?" has an answer.
    /// </summary>
    public bool IsTest { get; private set; }
}
