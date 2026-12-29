using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform.Email;

/// <summary>The mailbox as the admin portal shows it. The password never comes back out.</summary>
public sealed record EmailSettingsDto(
    string? Host,
    int Port,
    MailSecurity Security,
    string? Username,
    bool HasPassword,
    string? FromName,
    string? FromAddress,
    string? AdminAddress,
    bool IsEnabled,
    DateTime? CheckedAt,
    bool? CheckPassed,
    string? CheckMessage,
    string RowVersion);

/// <summary>Saving the mailbox. A blank password keeps the one already saved.</summary>
public sealed record SaveEmailSettingsRequest(
    string? Host,
    int Port,
    MailSecurity Security,
    string? Username,
    string? Password,
    string? FromName,
    string? FromAddress,
    string? AdminAddress,
    string? RowVersion);

/// <summary>Where a test message should land.</summary>
public sealed record SendTestEmailRequest(string To);

public sealed record EmailCheckDto(bool Ok, string Message, EmailSettingsDto Settings);

/// <summary>
/// The admin portal's Email (docs/29 §1): the one mailbox MediCore sends from. Set up like a payment
/// connector — the password encrypted, a real test before it can be switched on, and a switch — so
/// that "email is on" always means a message has actually reached a server from these settings.
/// </summary>
public sealed class EmailService(
    IPlatformDbContext db,
    IEmailSecrets secrets,
    IEmailSender sender,
    IPlatformAudit audit,
    TimeProvider time)
{
    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<EmailSettingsDto> GetAsync(CancellationToken cancellationToken = default) =>
        ToDto(await SettingsAsync(cancellationToken));

    public async Task<EmailSettingsDto> SaveAsync(SaveEmailSettingsRequest request, CancellationToken cancellationToken = default)
    {
        var settings = await SettingsAsync(cancellationToken);
        if (!string.IsNullOrWhiteSpace(request.RowVersion))
        {
            db.Entry(settings).Property(nameof(EmailSettings.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        }

        var password = string.IsNullOrWhiteSpace(request.Password) ? null : secrets.Protect(request.Password.Trim());
        settings.Set(
            request.Host,
            request.Port,
            request.Security,
            request.Username,
            password,
            request.FromName,
            request.FromAddress,
            request.AdminAddress,
            Now);
        audit.Log(PlatformAuditActions.EmailSettingsUpdated, details: new { settings.Host, settings.Port, settings.FromAddress });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(settings);
    }

    /// <summary>Sends a real message. A failure is an answer, not an error — and it switches email off.</summary>
    public async Task<EmailCheckDto> TestAsync(SendTestEmailRequest request, CancellationToken cancellationToken = default)
    {
        var settings = await SettingsAsync(cancellationToken);
        if (!settings.IsComplete)
        {
            return new EmailCheckDto(false, "Fill in the server, the port and the address to send from.", ToDto(settings));
        }

        var result = await SendAsync(settings, new EmailMessage(
            request.To.Trim(),
            "Medzivo: this mailbox works",
            "<p>This is the test message from Medzivo's admin portal.</p><p>If you are reading it, Medzivo can send email from this mailbox.</p>",
            "This is the test message from Medzivo's admin portal.\n\nIf you are reading it, Medzivo can send email from this mailbox."),
            cancellationToken);

        settings.Checked(result.Sent, result.Message, Now);
        audit.Log(PlatformAuditActions.EmailTested, details: new { to = request.To, result.Sent, result.Message });
        await db.SaveChangesAsync(cancellationToken);
        return new EmailCheckDto(result.Sent, result.Message, ToDto(settings));
    }

    public async Task<EmailSettingsDto> SetEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        var settings = await SettingsAsync(cancellationToken);
        if (settings.IsEnabled != enabled)
        {
            if (enabled)
            {
                settings.Enable(Now);
            }
            else
            {
                settings.Disable(Now);
            }

            audit.Log(enabled ? PlatformAuditActions.EmailEnabled : PlatformAuditActions.EmailDisabled);
            await db.SaveChangesAsync(cancellationToken);
        }

        return ToDto(settings);
    }

    /// <summary>Hands a message to the server these settings describe.</summary>
    internal async Task<EmailResult> SendAsync(EmailSettings settings, EmailMessage message, CancellationToken cancellationToken)
    {
        try
        {
            return await sender.SendAsync(Account(settings), message, cancellationToken);
        }
        catch (EmailSecretUnreadableException ex)
        {
            return new EmailResult(false, ex.Message);
        }
    }

    internal MailAccount Account(EmailSettings settings) => new(
        settings.Host!,
        settings.Port,
        settings.Security,
        settings.Username,
        string.IsNullOrEmpty(settings.PasswordProtected) ? null : secrets.Unprotect(settings.PasswordProtected),
        settings.FromName,
        settings.FromAddress!);

    /// <summary>The one row, made the first time the portal looks at it.</summary>
    internal async Task<EmailSettings> SettingsAsync(CancellationToken cancellationToken)
    {
        var settings = await db.EmailSettings.OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken);
        if (settings is not null)
        {
            return settings;
        }

        settings = new EmailSettings(Now);
        db.EmailSettings.Add(settings);
        await db.SaveChangesAsync(cancellationToken);
        return settings;
    }

    internal static EmailSettingsDto ToDto(EmailSettings s) => new(
        s.Host,
        s.Port,
        s.Security,
        s.Username,
        !string.IsNullOrEmpty(s.PasswordProtected),
        s.FromName,
        s.FromAddress,
        s.AdminAddress,
        s.IsEnabled,
        s.CheckedAt,
        s.CheckPassed,
        s.CheckMessage,
        RowVersions.Encode(s.RowVersion));
}
