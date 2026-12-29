using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

/// <summary>
/// A clinic's own subscription: what it is on, what it could move to, and — with no connector
/// taking payment — asking Medzivo to move it. Medzivo answers in the admin portal, and its own manual
/// change still wins. A clinic that owes money can still ask: owing is what asking is for.
/// </summary>
public sealed class SubscriptionApiTests(PlatformApiFactory factory) : IClassFixture<PlatformApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_clinic_asks_for_a_plan_and_the_portal_moves_it()
    {
        var (code, oneTime, created) = await factory.NewClinicAsync(plan: "Starter", trialDays: 14);
        var id = created["id"]!.GetValue<int>();
        using var admin = await factory.ClinicAdminAsync(code, oneTime);
        using var owner = await factory.OwnerAsync();

        // What the clinic is on, and what its dates mean, without anyone having to explain it.
        var before = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        before["plan"]!["name"]!.GetValue<string>().ShouldBe("Starter");
        before["status"]!.GetValue<string>().ShouldBe("trial");
        before["trialEndsAt"]!.GetValue<string>().ShouldNotBeNullOrWhiteSpace();
        before["limits"]!["doctors"]!.GetValue<int>().ShouldBe(1);
        before["request"].ShouldBeNull();
        var pro = before["plans"]!.AsArray().First(p => p!["name"]!.GetValue<string>() == "Pro")!;
        pro["isCurrent"]!.GetValue<bool>().ShouldBeFalse();

        // The plan it is already on is not something to ask for.
        var starter = before["plans"]!.AsArray().First(p => p!["name"]!.GetValue<string>() == "Starter")!["id"]!.GetValue<int>();
        await admin.PostAsJsonAsync("/api/subscription/request", new { planId = starter }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        var asked = await admin.PostAsJsonAsync("/api/subscription/request", new { planId = pro["id"]!.GetValue<int>(), note = "We are opening a second doctor." }, Ct).OkAsync();
        asked["status"]!.GetValue<string>().ShouldBe("pending");
        asked["fromPlanName"]!.GetValue<string>().ShouldBe("Starter");
        asked["askedBy"]!.GetValue<string>().ShouldNotBeNullOrWhiteSpace();

        // Medzivo sees it waiting, against the clinic that asked.
        var waiting = (await owner.GetAsync("/api/platform/plan-requests", Ct).OkAsync()).AsArray();
        waiting.ShouldContain(r => r!["id"]!.GetValue<long>() == asked["id"]!.GetValue<long>() && r["clinicId"]!.GetValue<int>() == id);

        // Asked again for something else: the first is taken back, so the portal sees only what the clinic wants now.
        var business = before["plans"]!.AsArray().FirstOrDefault(p => p!["name"]!.GetValue<string>() is "Business" or "Pro Plus");
        if (business is not null)
        {
            var second = await admin.PostAsJsonAsync("/api/subscription/request", new { planId = business["id"]!.GetValue<int>() }, Ct).OkAsync();
            var again = (await owner.GetAsync("/api/platform/plan-requests", Ct).OkAsync()).AsArray();
            again.ShouldNotContain(r => r!["id"]!.GetValue<long>() == asked["id"]!.GetValue<long>());
            await admin.PostAsync($"/api/subscription/request/{second["id"]!.GetValue<long>()}/withdraw", null, Ct).OkAsync(HttpStatusCode.NoContent);
            await admin.PostAsJsonAsync("/api/subscription/request", new { planId = pro["id"]!.GetValue<int>() }, Ct).OkAsync();
        }

        var pending = (await admin.GetAsync("/api/subscription", Ct).OkAsync())["request"]!;
        var requestId = pending["id"]!.GetValue<long>();

        // Medzivo says yes: the clinic is on the plan at once, with the plan's limits.
        var approved = await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/plan-requests/{requestId}/approve", new { note = "Welcome aboard." }, Ct).OkAsync();
        approved["status"]!.GetValue<string>().ShouldBe("approved");
        approved["decidedBy"]!.GetValue<string>().ShouldBe(PlatformApiFactory.OwnerEmail);

        var after = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        after["plan"]!["name"]!.GetValue<string>().ShouldBe("Pro");
        after["request"].ShouldBeNull();
        after["history"]!.AsArray().First(r => r!["id"]!.GetValue<long>() == requestId)!["decision"]!.GetValue<string>().ShouldBe("Welcome aboard.");
        (await owner.GetAsync($"/api/platform/clinics/{id}", Ct).OkAsync())["planName"]!.GetValue<string>().ShouldBe("Pro");

        // Moving plan is not being paid: the dates are what payment moves.
        after["paidUntil"].ShouldBeNull();
        after["status"]!.GetValue<string>().ShouldBe("trial");

        // A decision is made once.
        await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/plan-requests/{requestId}/approve", new { note = (string?)null }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
    }

    [Fact]
    public async Task A_refusal_comes_back_in_words_the_clinic_reads()
    {
        var (code, oneTime, created) = await factory.NewClinicAsync(plan: "Starter", trialDays: 14);
        var id = created["id"]!.GetValue<int>();
        using var admin = await factory.ClinicAdminAsync(code, oneTime);
        using var owner = await factory.OwnerAsync();

        var plans = (await admin.GetAsync("/api/subscription", Ct).OkAsync())["plans"]!.AsArray();
        var asked = await admin.PostAsJsonAsync("/api/subscription/request", new { planId = plans.First(p => p!["name"]!.GetValue<string>() == "Pro")!["id"]!.GetValue<int>() }, Ct).OkAsync();
        var requestId = asked["id"]!.GetValue<long>();

        // A refusal has to say why: the clinic is told, not left wondering.
        await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/plan-requests/{requestId}/refuse", new { reason = "" }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        var refused = await owner.PostAsJsonAsync($"/api/platform/clinics/{id}/plan-requests/{requestId}/refuse", new { reason = "Two months are owed on the current plan." }, Ct).OkAsync();
        refused["status"]!.GetValue<string>().ShouldBe("refused");

        var clinic = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        clinic["plan"]!["name"]!.GetValue<string>().ShouldBe("Starter");
        clinic["request"].ShouldBeNull();
        clinic["history"]!.AsArray().First(r => r!["id"]!.GetValue<long>() == requestId)!["decision"]!.GetValue<string>()
            .ShouldBe("Two months are owed on the current plan.");
    }

    [Fact]
    public async Task A_clinic_that_owes_money_can_still_ask_to_move()
    {
        var (code, oneTime, created) = await factory.NewClinicAsync(plan: "Starter", trialDays: 0);
        created["status"]!.GetValue<string>().ShouldBe("pastDue");
        using var admin = await factory.ClinicAdminAsync(code, oneTime);
        using var owner = await factory.OwnerAsync();
        var id = created["id"]!.GetValue<int>();

        // Owing money does not stop it asking — and once the grace runs out and the clinic is read-only,
        // asking is one of the few changes still open to it (PlatformApiTests keeps that list).

        var plans = (await admin.GetAsync("/api/subscription", Ct).OkAsync())["plans"]!.AsArray();
        var asked = await admin.PostAsJsonAsync("/api/subscription/request", new { planId = plans.First(p => p!["name"]!.GetValue<string>() == "Pro")!["id"]!.GetValue<int>(), note = "Moving up." }, Ct).OkAsync();
        asked["status"]!.GetValue<string>().ShouldBe("pending");

        // And Medzivo's own manual change is the same move, from the other side.
        var rows = (await owner.GetAsync($"/api/platform/clinics/{id}/plan-requests", Ct).OkAsync()).AsArray();
        rows.ShouldContain(r => r!["id"]!.GetValue<long>() == asked["id"]!.GetValue<long>());
    }
}
