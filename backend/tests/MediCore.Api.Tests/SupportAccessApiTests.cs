using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// MediCore Support (docs/27): a visit is MediCore's own record, in the platform database, and the clinic's
/// support account is temporary — made by the first visit, switched off the moment one ends. MediCore's
/// staff go in through a link the admin portal gives, once, for an hour at most; the clinic sees every
/// visit and can end it, and its audit log names who from MediCore did what.
/// </summary>
public sealed class SupportAccessApiTests(PlatformApiFactory factory) : IClassFixture<PlatformApiFactory>
{
    private const string Reason = "Checking why the till prints twice";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The clinic's support account row, or null while the clinic has none.</summary>
    private static async Task<JsonNode?> SupportUserAsync(HttpClient admin)
    {
        var users = await admin.GetAsync("/api/users?startRow=0&endRow=50&sortColumn=fullName&sortDirection=asc", Ct).OkAsync();
        return users["data"]!.AsArray().SingleOrDefault(u => u!["isSupport"]!.GetValue<bool>());
    }

    private static string CodeOf(string enterUrl) => enterUrl[(enterUrl.IndexOf("#code=", StringComparison.Ordinal) + "#code=".Length)..];

    private async Task<(string EnterUrl, long Id, JsonNode Link)> StartVisitAsync(HttpClient owner, int clinicId, string reason = Reason)
    {
        var link = await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/support-sessions", new { reason }, Ct).OkAsync(HttpStatusCode.Created);
        return (link["enterUrl"]!.GetValue<string>(), link["id"]!.GetValue<long>(), link);
    }

    [Fact]
    public async Task A_clinic_has_no_support_account_until_a_visit_and_its_users_can_never_change_it()
    {
        var (code, password, created) = await factory.NewClinicAsync(plan: "Starter");
        var clinicId = created["id"]!.GetValue<int>();
        using var admin = await factory.ClinicAdminAsync(code, password);
        using var owner = await factory.OwnerAsync();

        // Nothing of MediCore's sits in the clinic before it is needed.
        (await SupportUserAsync(admin)).ShouldBeNull();
        (await admin.GetAsync("/api/support-sessions", Ct).OkAsync()).AsArray().Count.ShouldBe(0);

        // A visit makes the account, for as long as it lasts.
        var (enterUrl, _, _) = await StartVisitAsync(owner, clinicId);
        (await SupportUserAsync(admin)).ShouldBeNull("the link has not been opened yet");
        using var support = factory.Client(code);
        var session = await support.PostAsJsonAsync("/api/auth/support", new { code = CodeOf(enterUrl) }, Ct).OkAsync();
        support.UseToken(session["accessToken"]!.GetValue<string>());

        var account = await SupportUserAsync(admin);
        account.ShouldNotBeNull();
        account!["username"]!.GetValue<string>().ShouldBe("medicore-support");
        account["fullName"]!.GetValue<string>().ShouldBe("Medzivo Support");
        account["roleName"]!.GetValue<string>().ShouldBe("Super Admin");
        account["isActive"]!.GetValue<bool>().ShouldBeTrue();
        var supportId = account["id"]!.GetValue<int>();

        // It has no password: signing in with its username is refused like an unknown user.
        await factory.Client(code).PostAsJsonAsync("/api/auth/login", new { username = "medicore-support", password = "Anything-12345" }, Ct)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);

        // The clinic's users cannot change it, switch it off, give it a password or delete it.
        var detail = await admin.GetAsync($"/api/users/{supportId}", Ct).OkAsync();
        detail["isSupport"]!.GetValue<bool>().ShouldBeTrue();
        var role = await admin.RoleIdAsync("Receptionist");
        await admin.PutAsJsonAsync($"/api/users/{supportId}", new { fullName = "Not support", email = (string?)null, allBranches = true, roleId = role, employeeId = (int?)null, rowVersion = detail["rowVersion"]!.GetValue<string>() }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
        await admin.PostAsync($"/api/users/{supportId}/deactivate", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
        await admin.PostAsJsonAsync($"/api/users/{supportId}/reset-password", new { newPassword = "Chosen-By-Clinic-1", mustChangePassword = false }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
        await admin.DeleteAsync($"/api/users/{supportId}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);

        // Nobody passes for MediCore, and support counts towards no limit: Starter's three users are
        // the clinic's own admin and two more, while support is signed in.
        await admin.PostAsJsonAsync("/api/users", new { username = "medicore-helpdesk", fullName = "Helpdesk", password = "Secret-2468", allBranches = true, roleId = role, mustChangePassword = false }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        for (var i = 0; i < 2; i++)
        {
            await admin.PostAsJsonAsync("/api/users", new { username = $"c{i}{Tag()[..6]}", fullName = "Receptionist", password = "Secret-2468", allBranches = true, roleId = role, mustChangePassword = false }, Ct).OkAsync(HttpStatusCode.Created);
        }

        (await owner.GetAsync($"/api/platform/clinics/{clinicId}/usage", Ct).OkAsync())["users"]!.GetValue<int>().ShouldBe(3);
        (await admin.GetAsync("/api/auth/me", Ct).OkAsync())["isSupport"]!.GetValue<bool>().ShouldBeFalse();
    }

    [Fact]
    public async Task Support_goes_in_once_through_the_portal_link_and_the_audit_log_names_who_from_MediCore()
    {
        var (code, password, created) = await factory.NewClinicAsync();
        var clinicId = created["id"]!.GetValue<int>();
        using var owner = await factory.OwnerAsync();

        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/support-sessions", new { reason = "Help" }, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        var (enterUrl, visitId, link) = await StartVisitAsync(owner, clinicId);
        enterUrl.ShouldStartWith($"https://{code}.{PlatformApiFactory.Domain}/support#code=");
        var endsAt = link["endsAt"]!.GetValue<DateTime>();
        endsAt.ShouldBeInRange(DateTime.UtcNow.AddMinutes(59), DateTime.UtcNow.AddMinutes(61));
        link["linkExpiresAt"]!.GetValue<DateTime>().ShouldBeLessThan(DateTime.UtcNow.AddMinutes(3));

        // The link's code opens the clinic as MediCore Support, with everything a Super Admin has.
        using var support = factory.Client(code);
        using var entered = await support.PostAsJsonAsync("/api/auth/support", new { code = CodeOf(enterUrl) }, Ct);
        var body = await entered.EnvelopeAsync();
        entered.StatusCode.ShouldBe(HttpStatusCode.OK, body.ToJsonString());
        var session = body["response"]!;
        support.UseToken(session["accessToken"]!.GetValue<string>());
        var user = session["user"]!;
        user["isSupport"]!.GetValue<bool>().ShouldBeTrue();
        user["username"]!.GetValue<string>().ShouldBe("medicore-support");
        user["role"]!["isSuperAdmin"]!.GetValue<bool>().ShouldBeTrue();
        user["support"]!["staffEmail"]!.GetValue<string>().ShouldBe(PlatformApiFactory.OwnerEmail);
        user["support"]!["reason"]!.GetValue<string>().ShouldBe(Reason);
        user["support"]!["endsAt"]!.GetValue<DateTime>().ShouldBe(endsAt, TimeSpan.FromSeconds(1));

        // The sign-in ends with the visit: the refresh cookie expires when the visit does.
        var cookie = entered.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("medicore_rt=", StringComparison.Ordinal));
        var expires = DateTime.Parse(cookie.Split(';').Select(p => p.Trim()).Single(p => p.StartsWith("expires=", StringComparison.OrdinalIgnoreCase))["expires=".Length..], CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);
        expires.ShouldBeLessThanOrEqualTo(endsAt.AddSeconds(1));

        // A link works once.
        await factory.Client(code).PostAsJsonAsync("/api/auth/support", new { code = CodeOf(enterUrl) }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SupportLinkInvalid);
        await factory.Client(code).PostAsJsonAsync("/api/auth/support", new { code = "not-a-code" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SupportLinkInvalid);

        // What support does is recorded under the name of the person from MediCore.
                var made = await support.PostAsJsonAsync("/api/catalog/diagnoses", new { code = Tag()[..6], name = "Fixed by support" }, Ct).OkAsync();
        (await support.PostAsync("/api/auth/refresh", null, Ct).OkAsync())["user"]!["support"]!["staffEmail"]!.GetValue<string>().ShouldBe(PlatformApiFactory.OwnerEmail);
        await support.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "x", newPassword = "Whatever-12345" }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);

        using var admin = await factory.ClinicAdminAsync(code, password);
        var created1 = await admin.GetAsync($"/api/audit-logs?startRow=0&endRow=5&entityName=Diagnosis&recordId={Id(made)}&action=Created", Ct).OkAsync();
        created1["data"]!.AsArray().Single()!["userName"]!.GetValue<string>().ShouldBe($"Medzivo Support ({PlatformApiFactory.OwnerEmail})");
        (await admin.GetAsync("/api/audit-logs?startRow=0&endRow=10&action=SupportSignIn", Ct).OkAsync())["data"]!.AsArray().Count.ShouldBe(1);

        // The clinic sees the visit under way — and ends it: support is signed out and the account goes off.
        var visits = await admin.GetAsync("/api/support-sessions", Ct).OkAsync();
        var visit = visits.AsArray().Single()!;
        LongId(visit).ShouldBe(visitId);
        visit["status"]!.GetValue<string>().ShouldBe("active");
        visit["staffName"]!.GetValue<string>().ShouldBe("Test Owner");
        visit["reason"]!.GetValue<string>().ShouldBe(Reason);
        var ended = await admin.PostAsync($"/api/support-sessions/{visitId}/end", null, Ct).OkAsync();
        ended["status"]!.GetValue<string>().ShouldBe("ended");
        ended["endedBy"]!.GetValue<string>().ShouldBe("admin");

        await support.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        await support.PostAsync("/api/auth/refresh", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionRevoked);
        await admin.PostAsync($"/api/support-sessions/{visitId}/end", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        (await SupportUserAsync(admin))!["isActive"]!.GetValue<bool>().ShouldBeFalse("the account is off between visits");
        (await admin.GetAsync("/api/audit-logs?startRow=0&endRow=10&action=SupportSessionEnded", Ct).OkAsync())["data"]!.AsArray().Count.ShouldBe(1);

        // Both logs have it; the portal lists the visit as the clinic does.
        var portalVisits = await owner.GetAsync($"/api/platform/clinics/{clinicId}/support-sessions", Ct).OkAsync();
        portalVisits.AsArray().Single()!["status"]!.GetValue<string>().ShouldBe("ended");
        var activity = await owner.GetAsync($"/api/platform/clinics/{clinicId}/activity", Ct).OkAsync();
        activity.AsArray().ShouldContain(e => e!["action"]!.GetValue<string>() == PlatformAuditActions.SupportSessionStarted && e["user"]!.GetValue<string>() == PlatformApiFactory.OwnerEmail);
    }

    [Fact]
    public async Task Two_people_from_MediCore_can_be_in_at_once_and_one_leaving_does_not_sign_the_other_out()
    {
        var (code, password, created) = await factory.NewClinicAsync();
        var clinicId = created["id"]!.GetValue<int>();
        using var owner = await factory.OwnerAsync();
        using var admin = await factory.ClinicAdminAsync(code, password);

        var (firstUrl, firstId, _) = await StartVisitAsync(owner, clinicId, "The owner asked about the stock count");
        var (secondUrl, secondId, _) = await StartVisitAsync(owner, clinicId, "A second pair of eyes on the same clinic");
        using var first = factory.Client(code);
        using var second = factory.Client(code);
        first.UseToken((await first.PostAsJsonAsync("/api/auth/support", new { code = CodeOf(firstUrl) }, Ct).OkAsync())["accessToken"]!.GetValue<string>());
        second.UseToken((await second.PostAsJsonAsync("/api/auth/support", new { code = CodeOf(secondUrl) }, Ct).OkAsync())["accessToken"]!.GetValue<string>());

        // One ends: the other stays in the clinic, on the account that is still on.
        await admin.PostAsync($"/api/support-sessions/{firstId}/end", null, Ct).OkAsync();
        await first.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        (await second.GetAsync("/api/auth/me", Ct).OkAsync())["support"]!["sessionId"]!.GetValue<long>().ShouldBe(secondId);
        (await SupportUserAsync(admin))!["isActive"]!.GetValue<bool>().ShouldBeTrue();

        // The last one out switches the account off.
        (await second.PostAsync("/api/auth/logout", null, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        await second.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        (await SupportUserAsync(admin))!["isActive"]!.GetValue<bool>().ShouldBeFalse();
    }

    [Fact]
    public async Task Signing_out_ends_the_visit_the_portal_can_end_one_and_a_closed_clinic_is_closed_to_support()
    {
        var (code, password, created) = await factory.NewClinicAsync();
        var clinicId = created["id"]!.GetValue<int>();
        using var owner = await factory.OwnerAsync();
        using var admin = await factory.ClinicAdminAsync(code, password);

        // Support signing out is the end of the visit, and of the account it was on.
        var (firstUrl, firstId, _) = await StartVisitAsync(owner, clinicId);
        using (var support = factory.Client(code))
        {
            var session = await support.PostAsJsonAsync("/api/auth/support", new { code = CodeOf(firstUrl) }, Ct).OkAsync();
            support.UseToken(session["accessToken"]!.GetValue<string>());
            (await support.PostAsync("/api/auth/logout", null, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
            await support.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        }

        var signedOut = (await admin.GetAsync("/api/support-sessions", Ct).OkAsync()).AsArray().Single(v => LongId(v!) == firstId)!;
        signedOut["status"]!.GetValue<string>().ShouldBe("ended");
        signedOut["endedBy"]!.GetValue<string>().ShouldBe($"Medzivo Support ({PlatformApiFactory.OwnerEmail})");
        (await SupportUserAsync(admin))!["isActive"]!.GetValue<bool>().ShouldBeFalse();

        // A visit ended from the portal before its link was opened: the link no longer works.
        var (secondUrl, secondId, _) = await StartVisitAsync(owner, clinicId, "Second look at the receipts");
        (await admin.GetAsync("/api/support-sessions", Ct).OkAsync()).AsArray().Single(v => LongId(v!) == secondId)!["status"]!.GetValue<string>().ShouldBe("waiting");
        var endedInPortal = await owner.PostAsync($"/api/platform/clinics/{clinicId}/support-sessions/{secondId}/end", null, Ct).OkAsync();
        endedInPortal["endedBy"]!.GetValue<string>().ShouldBe($"Medzivo admin portal ({PlatformApiFactory.OwnerEmail})");
        await factory.Client(code).PostAsJsonAsync("/api/auth/support", new { code = CodeOf(secondUrl) }, Ct)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SupportLinkInvalid);
        (await owner.GetAsync($"/api/platform/clinics/{clinicId}/activity", Ct).OkAsync()).AsArray()
            .ShouldContain(e => e!["action"]!.GetValue<string>() == PlatformAuditActions.SupportSessionEnded);

        // One clinic's visits are its own.
        var (otherCode, otherPassword, otherCreated) = await factory.NewClinicAsync();
        using var otherAdmin = await factory.ClinicAdminAsync(otherCode, otherPassword);
        (await otherAdmin.GetAsync("/api/support-sessions", Ct).OkAsync()).AsArray().Count.ShouldBe(0);
        await otherAdmin.PostAsync($"/api/support-sessions/{firstId}/end", null, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        (await owner.GetAsync($"/api/platform/clinics/{otherCreated["id"]!.GetValue<int>()}/support-sessions", Ct).OkAsync()).AsArray().Count.ShouldBe(0);

        // A suspended clinic is closed to support as to everyone; resumed, support can go in again.
        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/suspend", new { reason = "Paused" }, Ct).OkAsync();
        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/support-sessions", new { reason = Reason }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        await owner.PostAsync($"/api/platform/clinics/{clinicId}/resume", null, Ct).OkAsync();
        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/support-sessions", new { reason = Reason }, Ct).OkAsync(HttpStatusCode.Created);
        await owner.PostAsJsonAsync("/api/platform/clinics/999999/support-sessions", new { reason = Reason }, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
    }
}
