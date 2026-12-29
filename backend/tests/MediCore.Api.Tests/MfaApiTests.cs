using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>An administrator opens nothing without an authenticator (spec §14).</summary>
public sealed class MfaApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_administrator_sets_up_an_authenticator_and_signs_in_with_it()
    {
        using var root = await factory.AdminClientAsync();
        var security = await root.GetAsync("/api/settings/security", Ct).OkAsync();
        var (admin, adminId, username) = await factory.UserClientAsync("Clinic Admin");
        var (desk, _, _) = await factory.UserClientAsync("Receptionist");
        security["requireMfaForPrivileged"] = true;
        await root.PutAsJsonAsync("/api/settings/security", security, Ct).OkAsync();

        // Shut until it is set up; a receptionist is not asked.
        await admin.GetAsync("/api/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.MfaSetupRequired);
        (await admin.GetAsync("/api/auth/me", Ct).OkAsync())["mustSetUpMfa"]!.GetValue<bool>().ShouldBeTrue();
        await desk.GetAsync("/api/patients", Ct).OkAsync();

        var setup = await admin.PostAsync("/api/auth/mfa/setup", null, Ct).OkAsync();
        var secret = setup["secret"]!.GetValue<string>();
        (await admin.PostAsJsonAsync("/api/auth/mfa/enable", new { code = "000000" }, Ct)).StatusCode.ShouldNotBe(HttpStatusCode.OK);
        var step = PlatformApiFactory.CurrentStep();
        await admin.PostAsJsonAsync("/api/auth/mfa/enable", new { code = PlatformApiFactory.CodeFor(secret, step) }, Ct).OkAsync();
        await admin.GetAsync("/api/users", Ct).OkAsync();

        // Signing in asks for the code, and a code works once.
        var fresh = factory.NewClient();
        await fresh.PostAsJsonAsync("/api/auth/login", new { username, password = "Secret-2468" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.MfaRequired);
        await fresh.PostAsJsonAsync("/api/auth/login", new { username, password = "Secret-2468", code = PlatformApiFactory.CodeFor(secret, step) }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCode);
        await fresh.PostAsJsonAsync("/api/auth/login", new { username, password = "Secret-2468", code = PlatformApiFactory.CodeFor(secret, step + 1) }, Ct).OkAsync();

        // A lost phone: a super admin starts them again.
        using var own = await StepUpAsync(root);
        await own.PostAsync($"/api/users/{adminId}/reset-authenticator", null, Ct);
        await factory.NewClient().PostAsJsonAsync("/api/auth/login", new { username, password = "Secret-2468" }, Ct).OkAsync();

        security = await own.GetAsync("/api/settings/security", Ct).OkAsync();
        security["requireMfaForPrivileged"] = false;
        await own.PutAsJsonAsync("/api/settings/security", security, Ct).OkAsync();
    }

    private static async Task<HttpClient> StepUpAsync(HttpClient root)
    {
        var secret = (await root.PostAsync("/api/auth/mfa/setup", null, Ct).OkAsync())["secret"]!.GetValue<string>();
        await root.PostAsJsonAsync("/api/auth/mfa/enable", new { code = PlatformApiFactory.CodeFor(secret) }, Ct).OkAsync();
        return root;
    }
}
