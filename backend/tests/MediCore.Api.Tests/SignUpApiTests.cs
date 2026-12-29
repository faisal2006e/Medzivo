using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

/// <summary>
/// Signing up on the website: the form writes a row and sends a link, the link makes the
/// clinic, and both the new owner and Medzivo are told. Nothing exists before the link is opened —
/// which is what makes an anonymous endpoint onto a live server safe to have.
/// </summary>
public sealed partial class SignUpApiTests(SignUpApiFactory factory) : IClassFixture<SignUpApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_clinic_exists_only_once_the_link_in_the_email_is_opened()
    {
        using var owner = await factory.OwnerAsync();
        await MailboxOnAsync(owner);
        await SignUpOpenAsync(owner, true);

        var code = "s" + Guid.NewGuid().ToString("N")[..10];
        var email = $"{code}@example.test";
        using var site = factory.Client("www");

        // The form: one row and one email. No clinic, no database, no account.
        var asked = await site.PostAsJsonAsync("/api/public/sign-up", new
        {
            code,
            businessName = "City Heart Clinic",
            contactName = "Sara Khan",
            email,
            phone = "0300 1234567",
            planId = (int?)null,
        }, Ct).OkAsync();
        asked["email"]!.GetValue<string>().ShouldBe(email);
        await factory.Client(code).GetAsync("/api/public/host", Ct).OkAsync()
            .ContinueWith(t => t.Result["clinic"].ShouldBeNull(), Ct);

        var link = factory.Mail.To(email, "Finish setting up") ?? throw new InvalidOperationException("No link was sent.");
        link.Subject.ShouldContain("Medzivo");
        var token = TokenIn().Match(link.Text).Groups[1].Value;
        token.Length.ShouldBe(64);

        // The portal can see somebody is waiting, and the address is held meanwhile.
        var waiting = (await owner.GetAsync("/api/platform/sign-ups", Ct).OkAsync()).AsArray();
        waiting.ShouldContain(s => s!["code"]!.GetValue<string>() == code && s["status"]!.GetValue<string>() == "waiting");
        await site.PostAsJsonAsync("/api/public/sign-up", new
        {
            code,
            businessName = "Somebody else",
            contactName = "Imposter",
            email = "other@example.test",
            phone = (string?)null,
            planId = (int?)null,
        }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.ClinicCodeTaken);

        // The link: now there is a clinic, and it is theirs.
        var done = await site.PostAsJsonAsync("/api/public/sign-up/verify", new { token }, Ct).OkAsync();
        done["code"]!.GetValue<string>().ShouldBe(code);
        done["username"]!.GetValue<string>().ShouldBe("admin");
        done["oneTimePassword"]!.GetValue<string>().ShouldNotBeNullOrWhiteSpace();
        done["emailed"]!.GetValue<bool>().ShouldBeTrue();

        var host = await factory.Client(code).GetAsync("/api/public/host", Ct).OkAsync();
        host["clinic"]!["code"]!.GetValue<string>().ShouldBe(code);
        host["clinic"]!["status"]!.GetValue<string>().ShouldBe("trial");

        // The new owner is told where to go, and Medzivo gets its own copy.
        var welcome = factory.Mail.To(email, "is ready")!;
        welcome.Text.ShouldContain($"{code}.{PlatformApiFactory.Domain}");
        welcome.Text.ShouldContain(done["oneTimePassword"]!.GetValue<string>());
        factory.Mail.To(PlatformApiFactory.OwnerEmail)!.Subject.ShouldContain("New Medzivo clinic");

        // A clinic in Pakistan from its first minute: rupees, and Karachi's clock.
        var region = await factory.Client(code).GetAsync("/api/public/regional", Ct).OkAsync();
        region.ToJsonString().ShouldContain("PKR");
        region.ToJsonString().ShouldContain("Asia/Karachi");

        // The password works, once, and must be replaced.
        using var admin = await factory.ClinicAdminAsync(code, done["oneTimePassword"]!.GetValue<string>());
        (await admin.GetAsync("/api/auth/me", Ct).OkAsync())["username"]!.GetValue<string>().ShouldBe("admin");

        // The same link again builds nothing.
        await site.PostAsJsonAsync("/api/public/sign-up/verify", new { token }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidCode);
        (await owner.GetAsync("/api/platform/sign-ups", Ct).OkAsync()).AsArray()
            .ShouldContain(s => s!["code"]!.GetValue<string>() == code && s["status"]!.GetValue<string>() == "created");
    }

    [Fact]
    public async Task With_sign_up_closed_or_the_mailbox_off_the_website_is_told_so_and_nothing_is_written()
    {
        using var owner = await factory.OwnerAsync();
        await MailboxOnAsync(owner);
        await SignUpOpenAsync(owner, false);
        using var site = factory.Client("www");

        (await site.GetAsync("/api/public/sign-up", Ct).OkAsync())["open"]!.GetValue<bool>().ShouldBeFalse();
        var code = "s" + Guid.NewGuid().ToString("N")[..10];
        await site.PostAsJsonAsync("/api/public/sign-up", new
        {
            code,
            businessName = "Closed Doors",
            contactName = "Nobody",
            email = $"{code}@example.test",
            phone = (string?)null,
            planId = (int?)null,
        }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        (await owner.GetAsync("/api/platform/sign-ups", Ct).OkAsync()).AsArray()
            .ShouldNotContain(s => s!["code"]!.GetValue<string>() == code);

        // Open again, but with the mailbox switched off there is no link to send, so it stays shut.
        await SignUpOpenAsync(owner, true);
        await owner.PostAsync("/api/platform/email/disable", null, Ct).OkAsync();
        (await site.GetAsync("/api/public/sign-up", Ct).OkAsync())["open"]!.GetValue<bool>().ShouldBeFalse();
        await MailboxOnAsync(owner);
    }

    [Fact]
    public async Task The_portal_turns_one_away_and_the_address_is_free_again()
    {
        using var owner = await factory.OwnerAsync();
        await MailboxOnAsync(owner);
        await SignUpOpenAsync(owner, true);
        using var site = factory.Client("www");

        var code = "s" + Guid.NewGuid().ToString("N")[..10];
        await site.PostAsJsonAsync("/api/public/sign-up", new
        {
            code,
            businessName = "Rude Words Ltd",
            contactName = "Someone",
            email = $"{code}@example.test",
            phone = (string?)null,
            planId = (int?)null,
        }, Ct).OkAsync();

        var id = (await owner.GetAsync("/api/platform/sign-ups", Ct).OkAsync()).AsArray()
            .First(s => s!["code"]!.GetValue<string>() == code)!["id"]!.GetValue<long>();
        await owner.PostAsJsonAsync($"/api/platform/sign-ups/{id}/refuse", new { reason = "" }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        var refused = await owner.PostAsJsonAsync($"/api/platform/sign-ups/{id}/refuse", new { reason = "Not a name Medzivo gives out." }, Ct).OkAsync();
        refused["status"]!.GetValue<string>().ShouldBe("refused");

        // Its link is dead, and somebody else may have the address.
        var token = TokenIn().Match(factory.Mail.To($"{code}@example.test", "Finish setting up")!.Text).Groups[1].Value;
        await site.PostAsJsonAsync("/api/public/sign-up/verify", new { token }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidCode);
        await site.PostAsJsonAsync("/api/public/sign-up", new
        {
            code,
            businessName = "City Heart Clinic",
            contactName = "Sara Khan",
            email = $"other-{code}@example.test",
            phone = (string?)null,
            planId = (int?)null,
        }, Ct).OkAsync();
    }

    [Fact]
    public async Task The_mailbox_is_switched_on_only_after_a_message_actually_goes()
    {
        using var owner = await factory.OwnerAsync();
        var saved = await owner.PutAsJsonAsync("/api/platform/email", new
        {
            host = "smtp.example.test",
            port = 587,
            security = 1,
            username = "medzivo",
            password = "mailbox-secret-1",
            fromName = "Medzivo",
            fromAddress = "hello@medzivo.test",
            adminAddress = PlatformApiFactory.OwnerEmail,
            rowVersion = (string?)null,
        }, Ct).OkAsync();
        saved["hasPassword"]!.GetValue<bool>().ShouldBeTrue();
        saved.ToJsonString().ShouldNotContain("mailbox-secret-1");
        saved["isEnabled"]!.GetValue<bool>().ShouldBeFalse();

        // Not tried yet: it cannot be switched on.
        await owner.PostAsync("/api/platform/email/enable", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        // A test that fails is an answer, and leaves it off.
        factory.Mail.Answer = new(false, "smtp.example.test did not accept the username and password.");
        var refused = await owner.PostAsJsonAsync("/api/platform/email/test", new { to = PlatformApiFactory.OwnerEmail }, Ct).OkAsync();
        refused["ok"]!.GetValue<bool>().ShouldBeFalse();
        await owner.PostAsync("/api/platform/email/enable", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        // One that goes: the password reached the server as it was typed, and now it can be on.
        factory.Mail.Answer = new(true, "Kept by the stand-in mail server.");
        (await owner.PostAsJsonAsync("/api/platform/email/test", new { to = PlatformApiFactory.OwnerEmail }, Ct).OkAsync())["ok"]!.GetValue<bool>().ShouldBeTrue();
        factory.Mail.Sent.ShouldContain(s => s.Account.Password == "mailbox-secret-1" && s.Account.FromAddress == "hello@medzivo.test");
        (await owner.PostAsync("/api/platform/email/enable", null, Ct).OkAsync())["isEnabled"]!.GetValue<bool>().ShouldBeTrue();
    }

    [Fact]
    public async Task The_website_shows_the_plans_the_portal_keeps()
    {
        using var owner = await factory.OwnerAsync();
        using var site = factory.Client("www");
        var name = "Hidden " + Guid.NewGuid().ToString("N")[..6];
        await owner.PostAsJsonAsync("/api/platform/plans", new { name, monthlyPrice = 1, isActive = false }, Ct).OkAsync(HttpStatusCode.Created);

        var prices = await site.GetAsync("/api/public/plans", Ct).OkAsync();
        prices["currency"]!.GetValue<string>().ShouldBe("PKR");
        prices["trialDays"]!.GetValue<int>().ShouldBe(14);
        var names = prices["plans"]!.AsArray().Select(p => p!["name"]!.GetValue<string>()).ToList();
        names.ShouldContain("Starter");
        names.ShouldNotContain(name);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    /// <summary>A working mailbox, tested and switched on.</summary>
    private async Task MailboxOnAsync(HttpClient owner)
    {
        factory.Mail.Answer = new(true, "Kept by the stand-in mail server.");
        await owner.PutAsJsonAsync("/api/platform/email", new
        {
            host = "smtp.example.test",
            port = 587,
            security = 1,
            username = "medzivo",
            password = "mailbox-secret",
            fromName = "Medzivo",
            fromAddress = "hello@medzivo.test",
            adminAddress = PlatformApiFactory.OwnerEmail,
            rowVersion = (string?)null,
        }, Ct).OkAsync();
        await owner.PostAsJsonAsync("/api/platform/email/test", new { to = PlatformApiFactory.OwnerEmail }, Ct).OkAsync();
        await owner.PostAsync("/api/platform/email/enable", null, Ct).OkAsync();
    }

    private async Task SignUpOpenAsync(HttpClient owner, bool open)
    {
        await owner.PutAsJsonAsync("/api/platform/settings", new
        {
            currency = "PKR",
            defaultTrialDays = 14,
            graceDays = 7,
            closedClinicContact = (string?)null,
            signUpOpen = open,
        }, Ct).OkAsync();

        // The portal reads the switch back: a page that showed it off would save it off with the next change.
        (await owner.GetAsync("/api/platform/settings", Ct).OkAsync())["signUpOpen"]!.GetValue<bool>().ShouldBe(open);
    }

    [GeneratedRegex("token=([0-9a-f]{64})")]
    private static partial Regex TokenIn();
}
