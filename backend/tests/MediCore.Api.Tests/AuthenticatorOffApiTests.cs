using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// The authenticator switched off for the whole server (Security:Authenticator:Enabled): the password alone signs
/// in, nobody is asked for more, and whoever had set one up is asked for it again once it is back on.
/// </summary>
public sealed class AuthenticatorOffApiTests(ApiFactory clinic, PlatformApiFactory platform) : IClassFixture<ApiFactory>, IClassFixture<PlatformApiFactory>
{
    private static readonly Dictionary<string, string?> Off = new() { ["Security:Authenticator:Enabled"] = "false" };

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>Signs in and gives the session's two tokens, to use at the same clinic or portal once it asks for codes again.</summary>
    private static async Task<(string Access, string RefreshCookie)> SessionAsync(HttpClient client, string path, object credentials)
    {
        using var login = await client.PostAsJsonAsync(path, credentials, Ct);
        login.StatusCode.ShouldBe(HttpStatusCode.OK);
        var body = (await login.EnvelopeAsync())["response"]!;
        return ((body["session"] ?? body)["accessToken"]!.GetValue<string>(), login.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
    }

    private static Task<HttpResponseMessage> RefreshAsync(HttpClient client, string path, string cookie) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Post, path) { Headers = { { "Cookie", cookie } } }, Ct);

    [Fact]
    public async Task A_clinic_asks_nobody_for_a_code_while_it_is_off_and_asks_again_once_it_is_on()
    {
        using var root = await clinic.AdminClientAsync();
        var (admin, adminId, username) = await clinic.UserClientAsync("Clinic Admin");
        var (_, _, without) = await clinic.UserClientAsync("Clinic Admin");
        var secret = (await admin.PostAsync("/api/auth/mfa/setup", null, Ct).OkAsync())["secret"]!.GetValue<string>();
        await admin.PostAsJsonAsync("/api/auth/mfa/enable", new { code = PlatformApiFactory.CodeFor(secret) }, Ct).OkAsync();
        var security = await root.GetAsync("/api/settings/security", Ct).OkAsync();
        security["requireMfaForPrivileged"] = true;
        await root.PutAsJsonAsync("/api/settings/security", security, Ct).OkAsync();

        await using var off = clinic.WithSettings(Off);
        HttpClient Visitor(bool cookies = true) => off.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), HandleCookies = cookies });
        (await Visitor().GetAsync("/api/public/host", Ct).OkAsync())["authenticator"]!.GetValue<bool>().ShouldBeFalse();

        // With an authenticator or without one: the password, and then everything their role opens.
        foreach (var name in new[] { username, without })
        {
            using var client = Visitor();
            var session = await client.LoginAsync(name, "Secret-2468");
            session["user"]!["mustSetUpMfa"]!.GetValue<bool>().ShouldBeFalse();
            await client.GetAsync("/api/users", Ct).OkAsync();
        }

        // A password alone changes nobody's authenticator, their own or another's.
        using var open = Visitor();
        await open.LoginAsync(username, "Secret-2468");
        await open.PostAsync("/api/auth/mfa/setup", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        await open.PostAsJsonAsync("/api/auth/mfa/remove", new { password = "Secret-2468" }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        using var other = Visitor();
        await other.LoginAsync("admin", clinic.AdminCurrentPassword);
        await other.PostAsync($"/api/users/{adminId}/reset-authenticator", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        // Renewing keeps a session going, and what it is.
        using var plain = Visitor(cookies: false);
        const string login = "/api/auth/login", refresh = "/api/auth/refresh";
        var renewed = await SessionAsync(plain, login, new { username, password = "Secret-2468" });
        using (var again = await RefreshAsync(plain, refresh, renewed.RefreshCookie))
        {
            again.StatusCode.ShouldBe(HttpStatusCode.OK);
            renewed = ((await again.EnvelopeAsync())["response"]!["accessToken"]!.GetValue<string>(), again.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
        }

        var unaided = await SessionAsync(plain, login, new { username = without, password = "Secret-2468" });

        // On again: a session that skipped its user's code opens nothing and is not renewed. One whose user has
        // no authenticator goes on, to set one up.
        using var on = clinic.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), HandleCookies = false });
        on.UseToken(renewed.Access);
        await on.PostAsync("/api/auth/mfa/setup", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        on.DefaultRequestHeaders.Authorization = null;
        await RefreshAsync(on, refresh, renewed.RefreshCookie).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
        (await RefreshAsync(on, refresh, unaided.RefreshCookie).OkAsync())["user"]!["mustSetUpMfa"]!.GetValue<bool>().ShouldBeTrue();

        // The authenticator they had, and the clinic's own choice, are as they were left.
        (await clinic.NewClient().GetAsync("/api/public/host", Ct).OkAsync())["authenticator"]!.GetValue<bool>().ShouldBeTrue();
        await clinic.NewClient().PostAsJsonAsync("/api/auth/login", new { username, password = "Secret-2468" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.MfaRequired);
        using var asked = clinic.NewClient();
        (await asked.LoginAsync(without, "Secret-2468"))["user"]!["mustSetUpMfa"]!.GetValue<bool>().ShouldBeTrue();
        await asked.GetAsync("/api/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.MfaSetupRequired);
    }

    [Fact]
    public async Task The_admin_portal_opens_with_the_password_alone_while_it_is_off()
    {
        // The owner has an authenticator; the new person has none yet.
        using var owner = await platform.OwnerAsync();
        var email = $"off-{Tag()}@medicore.test";
        var added = await owner.PostAsJsonAsync("/api/platform/users", new { email, fullName = "Off Person" }, Ct).OkAsync(HttpStatusCode.Created);
        var firstPassword = added["oneTimePassword"]!.GetValue<string>();
        var userId = Id(added["user"]!);

        await using var off = platform.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(Off)));
        HttpClient Visitor(bool cookies = true) => off.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"https://admin.{PlatformApiFactory.Domain}"), HandleCookies = cookies });

        using var portal = Visitor();
        await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = "wrong-password-123" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        var step = await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = firstPassword }, Ct).OkAsync();
        step["step"]!.GetValue<string>().ShouldBe("signedIn");
        portal.UseToken(step["session"]!["accessToken"]!.GetValue<string>());

        // A password somebody else set still has to be changed before anything opens.
        await portal.GetAsync("/api/platform/clinics", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.PasswordChangeRequired);
        var newPassword = "Day-Shift-97531-" + Tag();
        var changed = await portal.PostAsJsonAsync("/api/platform/auth/change-password", new { currentPassword = firstPassword, newPassword }, Ct).OkAsync();
        portal.UseToken(changed["accessToken"]!.GetValue<string>());
        await portal.GetAsync("/api/platform/clinics", Ct).OkAsync();
        (await portal.PostAsync("/api/platform/auth/refresh", null, Ct).OkAsync())["accessToken"]!.GetValue<string>().ShouldNotBeNullOrEmpty();

        // The owner, too, and their authenticator is nobody's to take away meanwhile.
        using var ownerOff = Visitor();
        var signedIn = await ownerOff.PostAsJsonAsync("/api/platform/auth/login", new { email = PlatformApiFactory.OwnerEmail, password = PlatformApiFactory.OwnerPassword }, Ct).OkAsync();
        signedIn["step"]!.GetValue<string>().ShouldBe("signedIn");
        var ownerId = Id(signedIn["session"]!["user"]!);
        await portal.PostAsync($"/api/platform/users/{ownerId}/reset-authenticator", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        // On again: no session begun without a code carries on, whether or not its user has an authenticator,
        // and sign-in asks as before.
        using var plain = Visitor(cookies: false);
        using var on = platform.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"https://admin.{PlatformApiFactory.Domain}"), HandleCookies = false });
        foreach (var credentials in new object[] { new { email, password = newPassword }, new { email = PlatformApiFactory.OwnerEmail, password = PlatformApiFactory.OwnerPassword } })
        {
            var (access, cookie) = await SessionAsync(plain, "/api/platform/auth/login", credentials);
            on.UseToken(access);
            await on.PostAsync($"/api/platform/users/{ownerId}/reset-authenticator", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
            on.DefaultRequestHeaders.Authorization = null;
            await RefreshAsync(on, "/api/platform/auth/refresh", cookie).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
        }

        (await on.PostAsJsonAsync("/api/platform/auth/login", new { email, password = newPassword }, Ct).OkAsync())["step"]!.GetValue<string>().ShouldBe("setup");
        (await on.PostAsJsonAsync("/api/platform/auth/login", new { email = PlatformApiFactory.OwnerEmail, password = PlatformApiFactory.OwnerPassword }, Ct).OkAsync())["step"]!.GetValue<string>().ShouldBe("code");
        (await owner.GetAsync("/api/platform/users", Ct).OkAsync()).AsArray().Select(u => Id(u!)).ShouldContain(userId);
    }

    [Fact]
    public async Task While_the_portal_has_locked_somebody_out_the_right_password_is_answered_like_a_wrong_one()
    {
        using var owner = await platform.OwnerAsync();
        var email = $"locked-{Tag()}@medicore.test";
        var added = await owner.PostAsJsonAsync("/api/platform/users", new { email, fullName = "Locked Person" }, Ct).OkAsync(HttpStatusCode.Created);
        var password = added["oneTimePassword"]!.GetValue<string>();

        await using var off = platform.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(Off)));
        using var visitor = off.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"https://admin.{PlatformApiFactory.Domain}") });
        Task<HttpResponseMessage> TryAsync(string with) => visitor.PostAsJsonAsync("/api/platform/auth/login", new { email, password = with }, Ct);
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await TryAsync("Not-The-Password-1").FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        }

        // The password alone opens the portal here, so the lock must not tell a guesser when they have it.
        using var right = await TryAsync(password);
        using var wrong = await TryAsync("Not-The-Password-2");
        right.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        wrong.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        right.Headers.Contains("Set-Cookie").ShouldBeFalse();
        var (said, heard) = (await right.EnvelopeAsync(), await wrong.EnvelopeAsync());
        said["errors"]!["code"]!.GetValue<string>().ShouldBe(ErrorCodes.AccountLocked);
        heard["errors"]!["code"]!.GetValue<string>().ShouldBe(ErrorCodes.AccountLocked);
        heard["message"]!.GetValue<string>().ShouldBe(said["message"]!.GetValue<string>());
        heard["errors"]!["meta"]!.ToJsonString().ShouldBe(said["errors"]!["meta"]!.ToJsonString());
    }
}
