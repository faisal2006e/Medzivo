using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using MediCore.Domain.Reports;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Reports.Schedules;

/// <summary>The clinic's mailbox as the settings screen sees it. The password is never given back.</summary>
public sealed record ClinicMailboxDto(
    string? Host,
    int Port,
    MailSecurity Security,
    string? Username,
    bool HasPassword,
    string? FromName,
    string? FromAddress,
    bool IsEnabled,
    bool IsComplete,
    DateTime? CheckedAt,
    bool? CheckPassed,
    string? CheckMessage);

/// <summary>Null password: keep the one that is there. Empty string: forget it.</summary>
public sealed record SaveClinicMailboxRequest(
    string? Host,
    int Port,
    MailSecurity Security,
    string? Username,
    string? Password,
    string? FromName,
    string? FromAddress);

public sealed record SendTestEmailRequest(string To);

/// <summary>
/// The mailbox a clinic sends its own post from (docs/32 §6).
///
/// <para>
/// Deliberately the same shape as MediCore's own (docs/29 §1): the password is encrypted the way the
/// payment connectors' keys are, a test has to arrive somewhere before the switch will go on, and a
/// test that fails switches it off again rather than leaving a mailbox that silently swallows post.
/// </para>
/// </summary>
public sealed class ClinicMailService(
    IAppDbContext db,
    IEmailSender sender,
    IEmailSecrets secrets,
    TimeProvider time)
{
    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<ClinicMailboxDto> GetAsync(CancellationToken cancellationToken = default) =>
        Describe(await LoadAsync(cancellationToken));

    public async Task<ClinicMailboxDto> SaveAsync(SaveClinicMailboxRequest request, CancellationToken cancellationToken = default)
    {
        var mailbox = await LoadAsync(cancellationToken);
        var password = request.Password switch
        {
            null => null,
            "" => string.Empty,
            var secret => secrets.Protect(secret),
        };

        mailbox.Set(
            request.Host,
            request.Port,
            request.Security,
            request.Username,
            password,
            request.FromName,
            request.FromAddress,
            Now);

        await SaveChangesAsync(mailbox, cancellationToken);
        return Describe(mailbox);
    }

    /// <summary>Sends a test and records what the server said. It is the only way to switch sending on.</summary>
    public async Task<EmailResult> TestAsync(SendTestEmailRequest request, CancellationToken cancellationToken = default)
    {
        var mailbox = await LoadAsync(cancellationToken);
        if (!mailbox.IsComplete)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Fill in the server, the port and the address to send from.");
        }

        var result = await sender.SendAsync(
            Account(mailbox),
            new EmailMessage(
                request.To,
                "Test message from your clinic",
                "<p>This is a test. Your clinic can send email.</p><p>Reports you schedule will arrive from this address.</p>",
                "This is a test. Your clinic can send email.\n\nReports you schedule will arrive from this address."),
            cancellationToken);

        mailbox.Checked(result.Sent, result.Message, Now);
        await SaveChangesAsync(mailbox, cancellationToken);
        return result;
    }

    public async Task<ClinicMailboxDto> SetEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        var mailbox = await LoadAsync(cancellationToken);
        if (enabled)
        {
            mailbox.Enable(Now);
        }
        else
        {
            mailbox.Disable(Now);
        }

        await SaveChangesAsync(mailbox, cancellationToken);
        return Describe(mailbox);
    }

    /// <summary>The mailbox ready to send through, or null when the clinic has none switched on.</summary>
    public async Task<MailAccount?> AccountAsync(CancellationToken cancellationToken = default)
    {
        var mailbox = await db.ClinicMailboxes.AsNoTracking().OrderBy(box => box.Id).FirstOrDefaultAsync(cancellationToken);
        return mailbox is { IsUsable: true } ? Account(mailbox) : null;
    }

    private MailAccount Account(ClinicMailbox mailbox) => new(
        mailbox.Host!,
        mailbox.Port,
        mailbox.Security,
        mailbox.Username,
        mailbox.PasswordProtected is { Length: > 0 } secret ? secrets.Unprotect(secret) : null,
        mailbox.FromName,
        mailbox.FromAddress!);

    private async Task<ClinicMailbox> LoadAsync(CancellationToken cancellationToken)
    {
        var mailbox = await db.ClinicMailboxes.OrderBy(box => box.Id).FirstOrDefaultAsync(cancellationToken);
        if (mailbox is null)
        {
            mailbox = new ClinicMailbox(Now);
            db.ClinicMailboxes.Add(mailbox);
        }

        return mailbox;
    }

    private Task SaveChangesAsync(ClinicMailbox mailbox, CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);

    private static ClinicMailboxDto Describe(ClinicMailbox mailbox) => new(
        mailbox.Host,
        mailbox.Port,
        mailbox.Security,
        mailbox.Username,
        !string.IsNullOrEmpty(mailbox.PasswordProtected),
        mailbox.FromName,
        mailbox.FromAddress,
        mailbox.IsEnabled,
        mailbox.IsComplete,
        mailbox.CheckedAt,
        mailbox.CheckPassed,
        mailbox.CheckMessage);
}
