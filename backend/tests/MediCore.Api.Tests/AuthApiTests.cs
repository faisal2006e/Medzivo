using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

public sealed class AuthApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    [Fact]
    public async Task Login_sets_a_locked_down_refresh_cookie_and_returns_the_session()
    {
        using var client = factory.NewClient();
        using var response = await client.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = factory.AdminCurrentPassword }, TestContext.Current.CancellationToken);

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        var cookie = response.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("medicore_rt=", StringComparison.Ordinal)).ToLowerInvariant();
        cookie.ShouldContain("httponly");
        cookie.ShouldContain("secure");
        cookie.ShouldContain("samesite=strict");
        cookie.ShouldContain("path=/api/auth");

        var body = await response.EnvelopeAsync();
        body["isSuccess"]!.GetValue<bool>().ShouldBeTrue();
        body["response"]!["accessToken"]!.GetValue<string>().ShouldNotBeNullOrEmpty();
        body["response"]!["user"]!["role"]!["isSuperAdmin"]!.GetValue<bool>().ShouldBeTrue();
        body["response"]!["user"]!["permissions"]!.AsArray().Count.ShouldBe(MediCore.Application.Common.Security.Permissions.All.Count);
        body["response"]!["user"]!["settings"]!["regional"]!["currency"]!.GetValue<string>().ShouldBe("GBP");
        body.ToJsonString().ShouldNotContain("refreshToken", Case.Insensitive);
    }

    [Fact]
    public async Task Wrong_password_and_unknown_user_look_the_same()
    {
        using var client = factory.NewClient();
        var wrong = await client.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "nope" }, TestContext.Current.CancellationToken)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        var unknown = await client.PostAsJsonAsync("/api/auth/login", new { username = "ghost", password = "nope" }, TestContext.Current.CancellationToken)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);

        wrong["message"]!.GetValue<string>().ShouldBe(unknown["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Refresh_rotates_the_cookie_and_a_replayed_cookie_signs_the_family_out()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;

        // Login gave cookie A. Refresh → B (the client stores it), refresh again → C (B is now consumed).
        using var first = await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken);
        first.StatusCode.ShouldBe(HttpStatusCode.OK);
        var cookieB = first.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("medicore_rt=", StringComparison.Ordinal));

        using var second = await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken);
        second.StatusCode.ShouldBe(HttpStatusCode.OK, "the client now presents the rotated cookie");

        // An attacker replays the consumed cookie B.
        using var replayer = factory.NewClient();
        replayer.DefaultRequestHeaders.Add("Cookie", cookieB.Split(';')[0]);
        await replayer.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionRevoked);

        // The whole family is gone, including the newest cookie the legitimate client holds.
        await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionRevoked);
    }

    [Fact]
    public async Task Refresh_without_a_cookie_is_an_expired_session()
    {
        using var client = factory.NewClient();
        await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
    }

    [Fact]
    public async Task Logout_works_without_an_access_token_and_kills_the_refresh_cookie()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;
        client.DefaultRequestHeaders.Authorization = null;

        using var logout = await client.PostAsync("/api/auth/logout", null, TestContext.Current.CancellationToken);
        logout.StatusCode.ShouldBe(HttpStatusCode.NoContent);

        await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
    }

    [Fact]
    public async Task Changing_the_password_invalidates_the_old_access_token_immediately()
    {
        var (client, _, _) = await factory.UserClientAsync("Lab Technician");
        using var _1 = client;
        var oldToken = client.DefaultRequestHeaders.Authorization!.Parameter!;

        var session = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "Secret-2468", newPassword = "Better456" }, TestContext.Current.CancellationToken).OkAsync();
        var newToken = session["accessToken"]!.GetValue<string>();

        client.UseToken(oldToken);
        await client.GetAsync("/api/auth/me", TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);

        client.UseToken(newToken);
        (await client.GetAsync("/api/auth/me", TestContext.Current.CancellationToken).OkAsync())["mustChangePassword"]!.GetValue<bool>().ShouldBeFalse();
    }

    [Fact]
    public async Task A_weak_new_password_is_a_field_error()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;

        var body = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "Secret-2468", newPassword = "short" }, TestContext.Current.CancellationToken)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.PasswordPolicy);
        body["errors"]!["fields"]!["newPassword"].ShouldNotBeNull();
    }

    [Fact]
    public async Task A_temporary_password_only_opens_the_users_own_endpoints()
    {
        using var client = factory.NewClient();
        using var admin = await factory.AdminClientAsync();
        var roleId = await admin.RoleIdAsync("Doctor");
        var username = "tmp" + Guid.NewGuid().ToString("N")[..8];
        await admin.PostAsJsonAsync("/api/users", new { username, fullName = "Temp", password = "Secret-2468", allBranches = true, roleId, mustChangePassword = true }, TestContext.Current.CancellationToken).OkAsync(HttpStatusCode.Created);

        await client.LoginAsync(username, "Secret-2468");
        (await client.GetAsync("/api/auth/me", TestContext.Current.CancellationToken).OkAsync())["mustChangePassword"]!.GetValue<bool>().ShouldBeTrue();
        await client.GetAsync("/api/patients", TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.PasswordChangeRequired);

        var session = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "Secret-2468", newPassword = "Changed789" }, TestContext.Current.CancellationToken).OkAsync();
        client.UseToken(session["accessToken"]!.GetValue<string>());
        await client.GetAsync("/api/patients", TestContext.Current.CancellationToken).OkAsync();
    }

    [Fact]
    public async Task Deactivating_a_user_rejects_their_access_token_on_the_next_request()
    {
        var (client, userId, _) = await factory.UserClientAsync("Lab Technician");
        using var _1 = client;
        using var admin = await factory.AdminClientAsync();

        await client.GetAsync("/api/auth/me", TestContext.Current.CancellationToken).OkAsync();
        await admin.PostAsync($"/api/users/{userId}/deactivate", null, TestContext.Current.CancellationToken).OkAsync();

        await client.GetAsync("/api/auth/me", TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        await client.PostAsync("/api/auth/refresh", null, TestContext.Current.CancellationToken).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionRevoked);
    }

    [Fact]
    public async Task The_login_rate_limit_is_five_a_minute_per_address_and_username()
    {
        await using var strict = factory.WithSettings(new Dictionary<string, string?> { ["Security:LoginRateLimit:PermitLimit"] = "5" });
        using var client = strict.CreateClient(new() { BaseAddress = new Uri("https://localhost") });

        for (var i = 0; i < 5; i++)
        {
            await client.PostAsJsonAsync("/api/auth/login", new { username = "ratelimited", password = "nope" }, TestContext.Current.CancellationToken)
                .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        }

        using var sixth = await client.PostAsJsonAsync("/api/auth/login", new { username = "ratelimited", password = "nope" }, TestContext.Current.CancellationToken);
        sixth.StatusCode.ShouldBe(HttpStatusCode.TooManyRequests);
        sixth.Headers.RetryAfter.ShouldNotBeNull();
        (await sixth.EnvelopeAsync())["errors"]!["meta"]!["retryAfterSeconds"]!.GetValue<int>().ShouldBeGreaterThan(0);

        // A different username from the same address is not throttled.
        await client.PostAsJsonAsync("/api/auth/login", new { username = "someone-else", password = "nope" }, TestContext.Current.CancellationToken)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);

        // Patients have the same limit under a count of their own, and spaces round the name make no new name of it.
        foreach (var login in new[] { "ratelimited", " ratelimited", "  ratelimited", "\tratelimited", "RateLimited " })
        {
            await client.PostAsJsonAsync("/api/portal/login", new { login, password = "nope" }, TestContext.Current.CancellationToken)
                .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        }

        using var another = await client.PostAsJsonAsync("/api/portal/login", new { login = "   ratelimited", password = "nope" }, TestContext.Current.CancellationToken);
        another.StatusCode.ShouldBe(HttpStatusCode.TooManyRequests);
    }
}
