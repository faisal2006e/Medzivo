using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

/// <summary>
/// Paying by bank transfer: the admin portal keeps the accounts, a clinic is shown one of them and
/// sends the slip, and only Medzivo accepting it moves the clinic's plan and dates.
/// </summary>
public sealed class BankTransferApiTests(PlatformApiFactory factory) : IClassFixture<PlatformApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_clinic_pays_into_the_bank_and_says_so_and_only_Medzivos_word_records_it()
    {
        using var owner = await factory.OwnerAsync();
        var account = await AccountAsync(owner);
        var (code, oneTime, clinic) = await factory.NewClinicAsync(plan: "Starter", trialDays: 14);
        using var admin = await factory.ClinicAdminAsync(code, oneTime);
        var clinicId = clinic["id"]!.GetValue<int>();

        // The clinic is shown where to send the money, and nothing else about paying has changed.
        var before = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        before["bankTransfer"]!["accountName"]!.GetValue<string>().ShouldBe("Medzivo Private Limited");
        before["bankTransfer"]!["accountNumber"]!.GetValue<string>().ShouldBe("PK36SCBL0000001123456702");
        before["bankTransfer"]!["instructions"]!.GetValue<string>().ShouldContain("clinic code");
        before["transfers"]!.AsArray().Count.ShouldBe(0);
        var proId = before["plans"]!.AsArray().First(p => p!["name"]!.GetValue<string>() == "Pro")!["id"]!.GetValue<int>();

        // Only a picture or a PDF is a slip.
        using (var rubbish = new MultipartFormDataContent())
        {
            rubbish.Add(new ByteArrayContent("just text"u8.ToArray()), "file", "slip.png");
            rubbish.Add(new StringContent(proId.ToString(CultureInfo.InvariantCulture)), "planId");
            rubbish.Add(new StringContent("4500"), "amount");
            rubbish.Add(new StringContent(Today()), "paidOn");
            rubbish.Add(new StringContent("1"), "months");
            await admin.PostAsync("/api/subscription/transfer", rubbish, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        }

        var claim = await ClaimAsync(admin, proId, "4500", months: 1, reference: "FT26091812345");
        claim["status"]!.GetValue<string>().ShouldBe("waiting");
        claim["planName"]!.GetValue<string>().ShouldBe("Pro");
        var claimId = claim["id"]!.GetValue<long>();

        // Saying is not paying: nothing about the clinic has moved.
        var waiting = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        waiting["plan"]!["name"]!.GetValue<string>().ShouldBe("Starter");
        waiting["paidUntil"].ShouldBeNull();
        waiting["transfers"]!.AsArray().Count.ShouldBe(1);

        // Medzivo sees it waiting, with the slip it can look at.
        var queue = (await owner.GetAsync("/api/platform/transfers", Ct).OkAsync()).AsArray();
        queue.ShouldContain(t => t!["id"]!.GetValue<long>() == claimId && t["clinicId"]!.GetValue<int>() == clinicId);
        using (var slip = await owner.GetAsync($"/api/platform/clinics/{clinicId}/transfers/{claimId}/slip", Ct))
        {
            slip.StatusCode.ShouldBe(HttpStatusCode.OK);
            slip.Content.Headers.ContentType!.MediaType.ShouldBe("image/png");
            (await slip.Content.ReadAsByteArrayAsync(Ct)).Length.ShouldBe(Slip.Length);
        }

        // Accepted: it becomes a payment of Medzivo's own records, and the clinic moves to what it paid for.
        var accepted = await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/transfers/{claimId}/accept", new { note = "Seen on the statement." }, Ct).OkAsync();
        accepted["status"]!.GetValue<string>().ShouldBe("accepted");

        var paid = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        paid["plan"]!["name"]!.GetValue<string>().ShouldBe("Pro");
        paid["status"]!.GetValue<string>().ShouldBe("active");
        paid["paidUntil"].ShouldNotBeNull();
        var payments = (await owner.GetAsync($"/api/platform/clinics/{clinicId}/payments", Ct).OkAsync()).AsArray();
        var payment = payments.Single(p => p!["reference"]!.GetValue<string>() == "FT26091812345")!;
        payment["method"]!.GetValue<string>().ShouldBe("bankTransfer");
        decimal.Parse(payment["amount"]!.GetValue<string>(), CultureInfo.InvariantCulture).ShouldBe(4500m);

        // Answered once.
        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/transfers/{claimId}/accept", new { note = (string?)null }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);

        // A second transfer, refused: the clinic reads why, and nothing moves.
        var paidUntil = paid["paidUntil"]!.GetValue<string>();
        var second = await ClaimAsync(admin, proId, "4500", months: 1, reference: "FT26091899999");
        await owner.PostAsJsonAsync($"/api/platform/clinics/{clinicId}/transfers/{second["id"]!.GetValue<long>()}/refuse", new { reason = "" }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        var refused = await owner.PostAsJsonAsync(
            $"/api/platform/clinics/{clinicId}/transfers/{second["id"]!.GetValue<long>()}/refuse",
            new { reason = "Nothing with that reference reached the account." },
            Ct).OkAsync();
        refused["status"]!.GetValue<string>().ShouldBe("refused");

        var after = await admin.GetAsync("/api/subscription", Ct).OkAsync();
        after["paidUntil"]!.GetValue<string>().ShouldBe(paidUntil);
        after["transfers"]!.AsArray()
            .First(t => t!["id"]!.GetValue<long>() == second["id"]!.GetValue<long>())!["decision"]!.GetValue<string>()
            .ShouldBe("Nothing with that reference reached the account.");

        // Switched off, the clinic is shown no account at all.
        await owner.PostAsync($"/api/platform/receiving-accounts/{account}/hide", null, Ct).OkAsync();
        (await admin.GetAsync("/api/subscription", Ct).OkAsync())["bankTransfer"].ShouldBeNull();
        using var closed = new MultipartFormDataContent();
        closed.Add(new ByteArrayContent(Slip), "file", "slip.png");
        closed.Add(new StringContent(proId.ToString(CultureInfo.InvariantCulture)), "planId");
        closed.Add(new StringContent("4500"), "amount");
        closed.Add(new StringContent(Today()), "paidOn");
        closed.Add(new StringContent("1"), "months");
        await admin.PostAsync("/api/subscription/transfer", closed, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
    }

    [Fact]
    public async Task One_account_is_shown_at_a_time_and_one_that_was_paid_into_stays()
    {
        using var owner = await factory.OwnerAsync();
        var first = await AccountAsync(owner);
        var second = await AccountAsync(owner);
        var list = (await owner.GetAsync("/api/platform/receiving-accounts", Ct).OkAsync()).AsArray();
        list.Where(a => a!["isShown"]!.GetValue<bool>()).Select(a => a!["id"]!.GetValue<int>()).ShouldBe([second]);

        var (code, oneTime, created) = await factory.NewClinicAsync(plan: "Starter", trialDays: 14);
        using var admin = await factory.ClinicAdminAsync(code, oneTime);
        var claim = await ClaimAsync(admin, created["planId"]!.GetValue<int>(), "3000", months: 1, reference: "FT1");
        await owner.DeleteAsync($"/api/platform/receiving-accounts/{second}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InvalidState);
        await owner.DeleteAsync($"/api/platform/receiving-accounts/{first}", Ct).OkAsync(HttpStatusCode.NoContent);

        // Another clinic can neither see the slip nor say anything about the transfer.
        var (otherCode, otherOneTime, _) = await factory.NewClinicAsync(plan: "Starter", trialDays: 14);
        using var other = await factory.ClinicAdminAsync(otherCode, otherOneTime);
        (await other.GetAsync($"/api/subscription/transfer/{claim["id"]!.GetValue<long>()}/slip", Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await other.GetAsync("/api/subscription", Ct).OkAsync())["transfers"]!.AsArray().Count.ShouldBe(0);
        (await other.PostAsJsonAsync($"/api/platform/clinics/{created["id"]!.GetValue<int>()}/transfers/{claim["id"]!.GetValue<long>()}/accept", new { }, Ct))
            .IsSuccessStatusCode.ShouldBeFalse();
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    /// <summary>A one-pixel PNG: enough for the sniffer to know a picture when it sees one.</summary>
    private static readonly byte[] Slip = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    private static string Today() => DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>One of Medzivo's accounts, shown to clinics.</summary>
    private static async Task<int> AccountAsync(HttpClient owner)
    {
        var created = await owner.PostAsJsonAsync("/api/platform/receiving-accounts", new
        {
            accountName = "Medzivo Private Limited",
            bankName = "Standard Chartered",
            accountNumber = "PK36SCBL0000001123456702",
            instructions = "Put your clinic code in the transfer reference.",
        }, Ct).OkAsync(HttpStatusCode.Created);
        var id = created["id"]!.GetValue<int>();
        created["isShown"]!.GetValue<bool>().ShouldBeFalse();
        (await owner.PostAsync($"/api/platform/receiving-accounts/{id}/show", null, Ct).OkAsync())["isShown"]!.GetValue<bool>().ShouldBeTrue();
        return id;
    }

    private static async Task<JsonNode> ClaimAsync(HttpClient admin, int planId, string amount, int months, string reference)
    {
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Slip);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(file, "file", "slip.png");
        form.Add(new StringContent(planId.ToString(CultureInfo.InvariantCulture)), "planId");
        form.Add(new StringContent(amount), "amount");
        form.Add(new StringContent(Today()), "paidOn");
        form.Add(new StringContent(months.ToString(CultureInfo.InvariantCulture)), "months");
        form.Add(new StringContent(reference), "reference");
        return await admin.PostAsync("/api/subscription/transfer", form, Ct).OkAsync(HttpStatusCode.Created);
    }
}
