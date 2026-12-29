using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tenancy;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Tenancy;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// MediCore (docs/20, docs/21): the address decides the clinic, each clinic's data stays its own, the
/// admin portal manages them, and an unpaid or suspended clinic is held to its status.
/// </summary>
public sealed class PlatformApiTests(PlatformApiFactory factory) : IClassFixture<PlatformApiFactory>
{
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_address_decides_what_answers()
    {
        var (code, _, _) = await factory.NewClinicAsync();

        var admin = await factory.Client("admin").GetAsync("/api/public/host", Ct).OkAsync();
        admin["mode"]!.GetValue<string>().ShouldBe("multi");
        admin["kind"]!.GetValue<string>().ShouldBe("platform");
        admin["baseDomain"]!.GetValue<string>().ShouldBe(PlatformApiFactory.Domain);
        (await factory.Client("app").GetAsync("/api/public/host", Ct).OkAsync())["kind"]!.GetValue<string>().ShouldBe("finder");
        (await factory.Client("nobody-here").GetAsync("/api/public/host", Ct).OkAsync())["kind"]!.GetValue<string>().ShouldBe("unknown");

        var clinic = await factory.Client(code).GetAsync("/api/public/host", Ct).OkAsync();
        clinic["kind"]!.GetValue<string>().ShouldBe("clinic");
        clinic["clinic"]!["code"]!.GetValue<string>().ShouldBe(code);
        clinic["clinic"]!["status"]!.GetValue<string>().ShouldBe("trial");

        // Each API only where it belongs.
        await factory.Client(code).GetAsync("/api/platform/dashboard", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await factory.Client("admin").GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await factory.Client("app").PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "x" }, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await factory.Client("nobody-here").PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "x" }, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.ClinicNotFound);

        // The portal and the finder read MediCore's own UK defaults, a clinic its own name.
        (await factory.Client("admin").GetAsync("/api/public/regional", Ct).OkAsync())["businessName"]!.GetValue<string>().ShouldBe("Medzivo");
        (await factory.Client(code).GetAsync("/api/public/regional", Ct).OkAsync())["businessName"]!.GetValue<string>().ShouldBe($"Clinic {code}");
    }

    [Fact]
    public void Addresses_are_classified_by_the_base_domain()
    {
        TenantResolutionMiddleware.Classify("admin.medicore.local", "medicore.local").ShouldBe((HostKind.Platform, null));
        TenantResolutionMiddleware.Classify("APP.MediCore.local.", "medicore.local").ShouldBe((HostKind.Finder, null));
        // The bare domain and www are the public website (docs/24); "go to your clinic" is app. alone.
        TenantResolutionMiddleware.Classify("medicore.local", "medicore.local").ShouldBe((HostKind.Public, null));
        TenantResolutionMiddleware.Classify("www.medicore.local", "medicore.local").ShouldBe((HostKind.Public, null));
        TenantResolutionMiddleware.Classify("greenfield.medicore.local", "medicore.local").ShouldBe((HostKind.Clinic, "greenfield"));
        TenantResolutionMiddleware.Classify("a.b.medicore.local", "medicore.local").ShouldBe((HostKind.Unknown, null));
        TenantResolutionMiddleware.Classify("api.medicore.local", "medicore.local").ShouldBe((HostKind.Unknown, null));
        TenantResolutionMiddleware.Classify("greenfield.scholyn.net", "medicore.local").ShouldBe((HostKind.Unknown, null));
        TenantResolutionMiddleware.Classify("localhost", "medicore.local").ShouldBe((HostKind.Unknown, null));
    }

    [Fact]
    public async Task A_platform_user_signs_in_with_an_authenticator_set_up_the_first_time()
    {
        using var owner = await factory.OwnerAsync();
        var email = $"ops-{Tag()}@medicore.test";
        var added = await owner.PostAsJsonAsync("/api/platform/users", new { email, fullName = "Ops Person" }, Ct).OkAsync(HttpStatusCode.Created);
        var firstPassword = added["oneTimePassword"]!.GetValue<string>();

        using var portal = factory.Client("admin");
        await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = "wrong-password-123" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);

        var step = await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = firstPassword }, Ct).OkAsync();
        step["step"]!.GetValue<string>().ShouldBe("setup");
        var secret = step["secret"]!.GetValue<string>();
        step["otpauthUri"]!.GetValue<string>().ShouldStartWith("otpauth://totp/Medzivo:");
        var setupToken = step["setupToken"]!.GetValue<string>();

        var now = PlatformApiFactory.CurrentStep();
        await portal.PostAsJsonAsync("/api/platform/auth/setup", new { setupToken, code = PlatformApiFactory.CodeFor(secret, now + 5) }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCode);
        var session = await portal.PostAsJsonAsync("/api/platform/auth/setup", new { setupToken, code = PlatformApiFactory.CodeFor(secret, now) }, Ct).OkAsync();
        session["user"]!["mustChangePassword"]!.GetValue<bool>().ShouldBeTrue();
        session["user"]!["hasAuthenticator"]!.GetValue<bool>().ShouldBeTrue();

        // Until the one-time password is changed, only their own endpoints open.
        portal.UseToken(session["accessToken"]!.GetValue<string>());
        await portal.GetAsync("/api/platform/clinics", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.PasswordChangeRequired);
        (await portal.GetAsync("/api/platform/auth/me", Ct).OkAsync())["email"]!.GetValue<string>().ShouldBe(email);
        var newPassword = "Night-Shift-86420-" + Tag();
        var changed = await portal.PostAsJsonAsync("/api/platform/auth/change-password", new { currentPassword = firstPassword, newPassword }, Ct).OkAsync();
        portal.UseToken(changed["accessToken"]!.GetValue<string>());
        await portal.GetAsync("/api/platform/clinics", Ct).OkAsync();

        // The next sign-in asks for a code — a fresh one: the step used to set up does not work again.
        using var again = factory.Client("admin");
        var challenge = await again.PostAsJsonAsync("/api/platform/auth/login", new { email, password = newPassword }, Ct).OkAsync();
        challenge["step"]!.GetValue<string>().ShouldBe("code");
        var challengeToken = challenge["challengeToken"]!.GetValue<string>();
        await again.PostAsJsonAsync("/api/platform/auth/code", new { challengeToken, code = PlatformApiFactory.CodeFor(secret, now) }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCode);
        var signedIn = await again.PostAsJsonAsync("/api/platform/auth/code", new { challengeToken, code = PlatformApiFactory.CodeFor(secret, now + 1) }, Ct).OkAsync();
        signedIn["user"]!["mustChangePassword"]!.GetValue<bool>().ShouldBeFalse();

        // A refresh keeps the session; signing out ends it.
        (await again.PostAsync("/api/platform/auth/refresh", null, Ct).OkAsync())["accessToken"]!.GetValue<string>().ShouldNotBeNullOrEmpty();
        (await again.PostAsync("/api/platform/auth/logout", null, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        await again.PostAsync("/api/platform/auth/refresh", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_a_platform_account()
    {
        using var owner = await factory.OwnerAsync();
        var email = $"locked-{Tag()}@medicore.test";
        var firstPassword = (await owner.PostAsJsonAsync("/api/platform/users", new { email, fullName = "Soon Locked" }, Ct).OkAsync(HttpStatusCode.Created))["oneTimePassword"]!.GetValue<string>();
        using var portal = factory.Client("admin");
        for (var i = 0; i < 5; i++)
        {
            await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = "not-the-password-1" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        }

        await portal.PostAsJsonAsync("/api/platform/auth/login", new { email, password = firstPassword }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.AccountLocked);
    }

    [Fact]
    public async Task A_new_clinic_gets_its_own_database_seeded_with_a_one_time_password()
    {
        var (code, oneTimePassword, clinic) = await factory.NewClinicAsync();
        clinic["address"]!.GetValue<string>().ShouldBe($"https://{code}.{PlatformApiFactory.Domain}");
        clinic["databaseName"]!.GetValue<string>().ShouldBe($"{factory.Prefix}_{code}");
        clinic["limits"]!["doctors"].ShouldBeNull();

        using var client = factory.Client(code);
        await client.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "not-the-one-time-password" }, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);
        using var admin = await factory.ClinicAdminAsync(code, oneTimePassword);
        var me = await admin.GetAsync("/api/auth/me", Ct).OkAsync();
        me["settings"]!["business"]!["name"]!.GetValue<string>().ShouldBe($"Clinic {code}");
        (await admin.GetAsync("/api/branches/lookup", Ct).OkAsync())["items"]!.AsArray().Count.ShouldBe(1);

        // The provisioning ran as "system", never as the platform user who asked for it.
        using var owner = await factory.OwnerAsync();
        var id = clinic["id"]!.GetValue<int>();
        (await owner.GetAsync($"/api/platform/clinics/{id}/activity", Ct).OkAsync()).AsArray()
            .ShouldContain(e => e!["action"]!.GetValue<string>() == "ClinicCreated" && e["user"]!.GetValue<string>() == PlatformApiFactory.OwnerEmail);
        var usage = await owner.GetAsync($"/api/platform/clinics/{id}/usage", Ct).OkAsync();
        usage["users"]!.GetValue<int>().ShouldBe(1);
        usage["doctors"]!.GetValue<int>().ShouldBe(0);
        usage["patients"]!.GetValue<int>().ShouldBe(0);
    }

    [Fact]
    public async Task Codes_that_are_reserved_taken_or_malformed_are_refused()
    {
        using var owner = await factory.OwnerAsync();
        var (code, _, _) = await factory.NewClinicAsync();
        var planId = (await owner.GetAsync("/api/platform/plans", Ct).OkAsync()).AsArray()[0]!["id"]!.GetValue<int>();

        await owner.PostAsJsonAsync("/api/platform/clinics", new { code = "admin", name = "Sneaky", planId }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.ClinicCodeTaken);
        await owner.PostAsJsonAsync("/api/platform/clinics", new { code, name = "Twice", planId }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.ClinicCodeTaken);
        await owner.PostAsJsonAsync("/api/platform/clinics", new { code = "-bad-", name = "Bad", planId }, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        (await owner.GetAsync($"/api/platform/clinics/check-code?code={code}", Ct).OkAsync())["available"]!.GetValue<bool>().ShouldBeFalse();
        (await owner.GetAsync("/api/platform/clinics/check-code?code=www", Ct).OkAsync())["reason"]!.GetValue<string>().ShouldBe("Reserved for Medzivo.");
        (await owner.GetAsync($"/api/platform/clinics/check-code?code=free-{Tag()}", Ct).OkAsync())["available"]!.GetValue<bool>().ShouldBeTrue();
    }

    [Fact]
    public async Task Two_clinics_never_see_each_others_data()
    {
        var (a, aPassword, _) = await factory.NewClinicAsync();
        var (b, bPassword, _) = await factory.NewClinicAsync();
        using var clinicA = await factory.ClinicAdminAsync(a, aPassword);
        using var clinicB = await factory.ClinicAdminAsync(b, bPassword);

        // The same user id 1 in both, and each sees only its own business.
        (await clinicA.GetAsync("/api/auth/me", Ct).OkAsync())["id"]!.GetValue<int>().ShouldBe((await clinicB.GetAsync("/api/auth/me", Ct).OkAsync())["id"]!.GetValue<int>());
        var name = $"Only in {a}";
        var patient = Id(await PatientAsync(clinicA, name));
        (await clinicA.GetAsync($"/api/patients/lookup?search={Uri.EscapeDataString(name)}", Ct).OkAsync())["items"]!.AsArray().Count.ShouldBe(1);
        (await clinicB.GetAsync($"/api/patients/lookup?search={Uri.EscapeDataString(name)}", Ct).OkAsync())["items"]!.AsArray().Count.ShouldBe(0);
        await clinicB.GetAsync($"/api/patients/{patient}", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);

        // And at the database: the patient's row is in clinic A's own database, and in no other.
        (await StorageData.ClinicScalarAsync<int>(factory, a, "SELECT COUNT(*) FROM \"Patients\"")).ShouldBe(1);
        (await StorageData.ClinicScalarAsync<int>(factory, b, "SELECT COUNT(*) FROM \"Patients\"")).ShouldBe(0);

        // Settings are cached per clinic: renaming one leaves the other as it was.
        var business = await clinicA.GetAsync("/api/settings/business", Ct).OkAsync();
        business["name"] = $"Renamed {a}";
        await clinicA.PutAsJsonAsync("/api/settings/business", business, Ct).OkAsync();
        (await clinicA.GetAsync("/api/public/regional", Ct).OkAsync())["businessName"]!.GetValue<string>().ShouldBe($"Renamed {a}");
        (await clinicB.GetAsync("/api/public/regional", Ct).OkAsync())["businessName"]!.GetValue<string>().ShouldBe($"Clinic {b}");

        // A token opens its own clinic only.
        var tokenA = clinicA.DefaultRequestHeaders.Authorization!.Parameter!;
        using var stolen = factory.Client(b);
        stolen.UseToken(tokenA);
        await stolen.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);

        // Files too: a clinic's upload is served on its own address only.
        using var upload = new MultipartFormDataContent { { new ByteArrayContent(Png) { Headers = { ContentType = new MediaTypeHeaderValue("image/png") } }, "file", "logo.png" } };
        var logo = "/media/" + (await clinicA.PostAsync("/api/settings/logo", upload, Ct).OkAsync())["logoPath"]!.GetValue<string>();
        (await factory.Client(a).GetAsync(logo, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await factory.Client(b).GetAsync(logo, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await factory.Client("admin").GetAsync(logo, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Portal_tokens_and_clinic_tokens_are_refused_where_they_do_not_belong()
    {
        var (code, password, _) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);
        using var owner = await factory.OwnerAsync();

        using var portalTokenOnClinic = factory.Client(code);
        portalTokenOnClinic.UseToken(owner.DefaultRequestHeaders.Authorization!.Parameter!);
        await portalTokenOnClinic.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);

        using var clinicTokenOnPortal = factory.Client("admin");
        clinicTokenOnPortal.UseToken(clinic.DefaultRequestHeaders.Authorization!.Parameter!);
        await clinicTokenOnPortal.GetAsync("/api/platform/clinics", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
    }

    [Fact]
    public async Task A_suspended_clinic_is_closed_sign_in_included_until_it_is_resumed()
    {
        var (code, password, created) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);
        using var owner = await factory.OwnerAsync();
        var id = created["id"]!.GetValue<int>();
        await owner.PutAsJsonAsync("/api/platform/settings", new { currency = "PKR", defaultTrialDays = 14, graceDays = 7, closedClinicContact = "help@medicore.test" }, Ct).OkAsync();

        await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/suspend", new { reason = "Asked us to pause" }, Ct).OkAsync();
        var host = await factory.Client(code).GetAsync("/api/public/host", Ct).OkAsync();
        host["clinic"]!["status"]!.GetValue<string>().ShouldBe("suspended");
        host["clinic"]!["contact"]!.GetValue<string>().ShouldBe("help@medicore.test");
        var refused = await clinic.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.ClinicSuspended);
        refused["errors"]!["meta"]!["contact"]!.GetValue<string>().ShouldBe("help@medicore.test");
        await factory.Client(code).PostAsJsonAsync("/api/auth/login", new { username = "admin", password = PlatformApiFactory.ClinicAdminPassword }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.ClinicSuspended);

        (await owner.PostAsync($"/api/platform/clinics/{id}/resume", null, Ct).OkAsync())["status"]!.GetValue<string>().ShouldBe("trial");
        await clinic.GetAsync("/api/auth/me", Ct).OkAsync();

        await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/cancel", new { reason = "Closed down" }, Ct).OkAsync();
        await clinic.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.ClinicClosed);
    }

    [Fact]
    public async Task The_owner_gives_a_locked_out_clinic_admin_a_way_back_in()
    {
        var (code, password, created) = await factory.NewClinicAsync();
        using var clinic = await factory.ClinicAdminAsync(code, password);
        using var owner = await factory.OwnerAsync();
        var id = created["id"]!.GetValue<int>();

        // Wrong passwords until the clinic locks its admin out; then even the right one is refused.
        using var guesser = factory.Client(code);
        for (var attempt = 0; attempt < 5; attempt++)
        {
            using var _ = await guesser.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = "Not-The-Password-1" }, Ct);
        }

        await guesser.PostAsJsonAsync("/api/auth/login", new { username = "admin", password = PlatformApiFactory.ClinicAdminPassword }, Ct)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.AccountLocked);

        var reset = await owner.PostAsync($"/api/platform/clinics/{id}/reset-admin-password", null, Ct).OkAsync();
        reset["username"]!.GetValue<string>().ShouldBe("admin");
        reset["address"]!.GetValue<string>().ShouldBe($"https://{code}.{PlatformApiFactory.Domain}");
        var oneTimePassword = reset["oneTimePassword"]!.GetValue<string>();

        // Every session the admin had ends, and the old password opens nothing.
        await clinic.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
        await factory.Client(code).PostAsJsonAsync("/api/auth/login", new { username = "admin", password = PlatformApiFactory.ClinicAdminPassword }, Ct)
            .FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.InvalidCredentials);

        // The one-time password does — unlocked — and must be replaced before anything else.
        using var back = factory.Client(code);
        var session = await back.LoginAsync("admin", oneTimePassword);
        session["user"]!["mustChangePassword"]!.GetValue<bool>().ShouldBeTrue();
        back.UseToken(session["accessToken"]!.GetValue<string>());
        await back.GetAsync("/api/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.PasswordChangeRequired);

        var activity = await owner.GetAsync($"/api/platform/clinics/{id}/activity", Ct).OkAsync();
        var entry = activity.AsArray().First(e => e!["action"]!.GetValue<string>() == PlatformAuditActions.ClinicAdminPasswordReset)!;
        entry["user"]!.GetValue<string>().ShouldBe(PlatformApiFactory.OwnerEmail);

        // A clinic that does not exist has no admin to reset.
        await owner.PostAsync("/api/platform/clinics/999999/reset-admin-password", null, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
    }

    [Fact]
    public async Task An_unpaid_clinic_turns_read_only_after_the_grace_and_a_payment_opens_it_again()
    {
        var (code, password, created) = await factory.NewClinicAsync(trialDays: 0);
        created["status"]!.GetValue<string>().ShouldBe("pastDue");
        using var clinic = await factory.ClinicAdminAsync(code, password);
        using var owner = await factory.OwnerAsync();
        var id = created["id"]!.GetValue<int>();

        // A grace of 0 days: the hourly check makes it read-only now.
        await owner.PutAsJsonAsync("/api/platform/settings", new { currency = "PKR", defaultTrialDays = 14, graceDays = 0, closedClinicContact = (string?)null }, Ct).OkAsync();
        try
        {
            await RunStatusCheckAsync();
        }
        finally
        {
            await owner.PutAsJsonAsync("/api/platform/settings", new { currency = "PKR", defaultTrialDays = 14, graceDays = 7, closedClinicContact = (string?)null }, Ct).OkAsync();
        }

        (await owner.GetAsync($"/api/platform/clinics/{id}", Ct).OkAsync())["status"]!.GetValue<string>().ShouldBe("readOnly");
        (await factory.Client(code).GetAsync("/api/public/host", Ct).OkAsync())["clinic"]!["status"]!.GetValue<string>().ShouldBe("readOnly");

        // Reading, signing in and running reports go on; changing anything does not.
        await clinic.GetAsync("/api/auth/me", Ct).OkAsync();
        await clinic.PostAsJsonAsync("/api/reports/patient-register/run", new { from = "2026-01-01", to = "2026-01-31" }, Ct).OkAsync();
        await clinic.PostAsJsonAsync("/api/catalog/diagnoses", new { code = Tag()[..6], name = "Blocked" }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.ClinicReadOnly);
        await factory.Client(code).LoginAsync("admin", PlatformApiFactory.ClinicAdminPassword);

        // A payment opens it again at once.
        var paid = await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/payments", new { amount = "39.00", paidOn = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), method = "bankTransfer", reference = "TEST-1", months = 2 }, Ct).OkAsync(HttpStatusCode.Created);
        paid["clinic"]!["status"]!.GetValue<string>().ShouldBe("active");
        await clinic.PostAsJsonAsync("/api/catalog/diagnoses", new { code = Tag()[..6], name = "Allowed" }, Ct).OkAsync();

        // Voiding the payment takes it back.
        var paymentId = paid["payment"]!["id"]!.GetValue<int>();
        var voided = await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/payments/{paymentId}/void", new { reason = "Entered twice" }, Ct).OkAsync();
        voided["clinic"]!["paidUntil"].ShouldBeNull();
        voided["clinic"]!["status"]!.GetValue<string>().ShouldBe("pastDue");
        (await owner.GetAsync($"/api/platform/clinics/{id}/payments", Ct).OkAsync()).AsArray()[0]!["voidReason"]!.GetValue<string>().ShouldBe("Entered twice");
    }

    [Fact]
    public void Only_the_marked_changes_stay_open_on_a_read_only_clinic()
    {
        var allowed = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<AllowedWhenReadOnlyAttribute>() is not null)
            .Select(e => e.RoutePattern.RawText!)
            .Order(StringComparer.Ordinal)
            .ToList();

        allowed.ShouldBe(
        [
            "api/auth/change-password",
            "api/auth/login",
            "api/auth/logout",
            "api/auth/mfa/enable",
            "api/auth/mfa/remove",
            "api/auth/mfa/setup",
            "api/auth/refresh",
            "api/auth/support",
            // Drawing a template with made-up data writes nothing (docs/33 §3).
            "api/email-templates/preview",
            "api/portal/login",
            "api/portal/logout",
            // Trying a report out reads and writes nothing, as running one does (docs/32 §3).
            "api/report-builder/preview",
            // Sending a schedule now reads the clinic and writes only the line saying it went (docs/32 §6).
            "api/report-schedules/{id:int}/run",
            "api/reports/{reportId}/export",
            "api/reports/{reportId}/run",
            // Owing money is what these are for: asking for a plan, and saying a transfer was sent.
            "api/subscription/request",
            "api/subscription/request/{requestId:long}/withdraw",
            "api/subscription/transfer",
            "api/support-sessions/{id:long}/end",
        ]);
    }

    [Fact]
    public async Task Plan_limits_hold_inside_the_clinic()
    {
        var (code, password, created) = await factory.NewClinicAsync(plan: "Starter");
        created["limits"]!["doctors"]!.GetValue<int>().ShouldBe(1);
        using var clinic = await factory.ClinicAdminAsync(code, password);

        await clinic.PostAsJsonAsync("/api/doctors", new { displayName = "Dr One", visitMinutes = 15 }, Ct).OkAsync();
        var refused = await clinic.PostAsJsonAsync("/api/doctors", new { displayName = "Dr Two", visitMinutes = 15 }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.PlanLimit);
        refused["errors"]!["meta"]!["allowed"]!.GetValue<int>().ShouldBe(1);
        await clinic.PostAsJsonAsync("/api/branches", new { code = "B2", name = "Branch two", type = "clinic" }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.PlanLimit);

        // Three users on Starter: the admin and two more.
        var role = await clinic.RoleIdAsync("Receptionist");
        for (var i = 0; i < 2; i++)
        {
            await clinic.PostAsJsonAsync("/api/users", new { username = $"c{i}{Tag()[..6]}", fullName = "Receptionist", password = "Secret-2468", allBranches = true, roleId = role, mustChangePassword = false }, Ct).OkAsync(HttpStatusCode.Created);
        }

        await clinic.PostAsJsonAsync("/api/users", new { username = $"c9{Tag()[..6]}", fullName = "One too many", password = "Secret-2468", allBranches = true, roleId = role, mustChangePassword = false }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.PlanLimit);

        // The owner raises this clinic's own limit: the second doctor can be added.
        using var owner = await factory.OwnerAsync();
        var id = created["id"]!.GetValue<int>();
        var current = await owner.GetAsync($"/api/platform/clinics/{id}", Ct).OkAsync();
        await owner.PutAsJsonAsync($"/api/platform/clinics/{id}", new
        {
            name = current["name"]!.GetValue<string>(),
            planId = current["planId"]!.GetValue<int>(),
            maxBranches = (int?)null,
            maxDoctors = 2,
            maxUsers = (int?)null,
            contactName = "Test Contact",
            rowVersion = current["rowVersion"]!.GetValue<string>(),
        }, Ct).OkAsync();
        await clinic.PostAsJsonAsync("/api/doctors", new { displayName = "Dr Two", visitMinutes = 15 }, Ct).OkAsync();
    }

    [Fact]
    public async Task The_dashboard_counts_the_clinics_and_the_activity_log_records_the_changes()
    {
        var (_, _, created) = await factory.NewClinicAsync(plan: "Standard");
        using var owner = await factory.OwnerAsync();
        var dashboard = await owner.GetAsync("/api/platform/dashboard", Ct).OkAsync();
        dashboard["clinics"]!["total"]!.GetValue<int>().ShouldBeGreaterThanOrEqualTo(1);
        dashboard["currency"]!.GetValue<string>().ShouldBe("PKR");
        dashboard["recent"]!.AsArray().ShouldContain(s => s!["id"]!.GetValue<int>() == created["id"]!.GetValue<int>());

        var activity = await owner.GetAsync($"/api/platform/activity?clinicId={created["id"]!.GetValue<int>()}", Ct).OkAsync();
        activity["items"]!.AsArray().ShouldContain(e => e!["action"]!.GetValue<string>() == "ClinicCreated");
        (await owner.GetAsync("/api/platform/activity?action=SignedIn", Ct).OkAsync())["total"]!.GetValue<int>().ShouldBeGreaterThanOrEqualTo(1);

        // Plans: a new one is offered; a duplicate name is refused.
        var plan = await owner.PostAsJsonAsync("/api/platform/plans", new { name = $"Custom {Tag()}", monthlyPrice = "59.00", maxBranches = 3, maxDoctors = 6, maxUsers = 20, isActive = true }, Ct).OkAsync(HttpStatusCode.Created);
        await owner.PostAsJsonAsync("/api/platform/plans", new { name = plan["name"]!.GetValue<string>(), monthlyPrice = "1.00", isActive = true }, Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.Duplicate);

        // Nobody deactivates themselves.
        var me = await owner.GetAsync("/api/platform/auth/me", Ct).OkAsync();
        await owner.PostAsync($"/api/platform/users/{me["id"]!.GetValue<int>()}/deactivate", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
    }

    private async Task RunStatusCheckAsync()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>().Set(HostKind.Platform, null);
        await scope.ServiceProvider.GetRequiredService<ClinicStatusChecker>().RunAsync(Ct);
    }
}
