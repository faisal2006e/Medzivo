using MediCore.Application.Common.Abstractions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// Medzivo with many clinics and a stand-in mail server: it keeps what it is handed instead
/// of sending it, so a test can read the link out of the email the way a person would.
/// </summary>
public class SignUpApiFactory : PlatformApiFactory
{
    public FakeMailServer Mail { get; } = new();

    protected override void ConfigureServices(IServiceCollection services)
    {
        services.RemoveAll<IEmailSender>();
        services.AddSingleton<IEmailSender>(Mail);
    }
}

/// <summary>A mail server that keeps every message, and refuses when a test says it should.</summary>
public sealed class FakeMailServer : IEmailSender
{
    private readonly Lock _lock = new();

    /// <summary>In the order they were sent, so "the last one" means what it says.</summary>
    public List<(MailAccount Account, EmailMessage Message)> Sent { get; } = [];

    /// <summary>What the next send answers. Set it to a refusal to see what the pages do then.</summary>
    public EmailResult Answer { get; set; } = new(true, "Kept by the stand-in mail server.");

    public Task<EmailResult> SendAsync(MailAccount account, EmailMessage message, CancellationToken cancellationToken = default)
    {
        if (Answer.Sent)
        {
            lock (_lock)
            {
                Sent.Add((account, message));
            }
        }

        return Task.FromResult(Answer);
    }

    /// <summary>The last message sent to an address, or null when nothing was.</summary>
    public EmailMessage? To(string address)
    {
        lock (_lock)
        {
            return Sent.Where(s => string.Equals(s.Message.To, address, StringComparison.OrdinalIgnoreCase))
                .Select(s => s.Message)
                .LastOrDefault();
        }
    }

    /// <summary>The first message to an address whose subject says what it is.</summary>
    public EmailMessage? To(string address, string subjectContains)
    {
        lock (_lock)
        {
            return Sent.Where(s =>
                    string.Equals(s.Message.To, address, StringComparison.OrdinalIgnoreCase)
                    && s.Message.Subject.Contains(subjectContains, StringComparison.OrdinalIgnoreCase))
                .Select(s => s.Message)
                .LastOrDefault();
        }
    }
}
