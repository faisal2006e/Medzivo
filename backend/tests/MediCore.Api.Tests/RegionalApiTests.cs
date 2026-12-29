using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

/// <summary>
/// Language &amp; region (the NewSchoolSystems regional model): one setting for the business,
/// UK by default, delivered with the session and to the sign-in page, changed field-checked.
/// One class, one database: the tests here change the business-wide setting in order.
/// </summary>
public sealed class RegionalApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_new_business_is_set_up_for_the_united_kingdom()
    {
        using var admin = await factory.AdminClientAsync();

        var regional = await admin.GetAsync("/api/settings/regional", Ct).OkAsync();
        var settings = regional["settings"]!;
        settings["country"]!.GetValue<string>().ShouldBe("GB");
        settings["currency"]!.GetValue<string>().ShouldBe("GBP");
        settings["timeZone"]!.GetValue<string>().ShouldBe("Europe/London");
        settings["dateFormat"]!.GetValue<string>().ShouldBe("DD/MM/YYYY");
        settings["timeFormat"]!.GetValue<string>().ShouldBe("24h");
        settings["weekendDays"]!.AsArray().Select(d => d!.GetValue<int>()).ShouldBe([0, 6]);
        regional["choices"]!["currencies"]!.AsArray().Select(c => c!.GetValue<string>()).ShouldContain("GBP");
        regional["choices"]!["locales"]!.AsArray().Select(c => c!.GetValue<string>()).ShouldBe(["en"]);

        // The session carries it, so every screen formats the same way.
        var me = await admin.GetAsync("/api/auth/me", Ct).OkAsync();
        me["settings"]!["regional"]!["currency"]!.GetValue<string>().ShouldBe("GBP");
        me["settings"]!.AsObject().ContainsKey("currency").ShouldBeFalse();

    }

    [Fact]
    public async Task The_sign_in_page_can_read_the_business_name_and_region_before_anyone_signs_in()
    {
        using var anonymous = factory.NewClient();

        var page = await anonymous.GetAsync("/api/public/regional", Ct).OkAsync();

        page["businessName"]!.GetValue<string>().ShouldNotBeNullOrEmpty();
        page["regional"]!["locale"]!.GetValue<string>().ShouldBe("en");
        await anonymous.GetAsync("/api/settings/regional", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);

        // One clinic per installation: there is no platform database, so nothing here may want one.
    }

    [Fact]
    public async Task Every_bad_field_is_reported_at_once_and_nothing_is_saved()
    {
        using var admin = await factory.AdminClientAsync();
        var current = (await admin.GetAsync("/api/settings/regional", Ct).OkAsync())["settings"]!.AsObject();
        var body = JsonNode.Parse(current.ToJsonString())!.AsObject();
        body["currency"] = "ZZZ";
        body["timeZone"] = "Mars/Olympus";
        body["weekendDays"] = new JsonArray(1, 2, 3, 4);
        body["phoneCode"] = "0044";
        body["dateFormat"] = "YY/M/D";

        var failed = await admin.PutAsJsonAsync("/api/settings/regional", body, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        failed["errors"]!["fields"]!.AsObject().Select(f => f.Key).Order()
            .ShouldBe(["currency", "dateFormat", "phoneCode", "timeZone", "weekendDays"]);
        (await admin.GetAsync("/api/settings/regional", Ct).OkAsync())["settings"]!["currency"]!.GetValue<string>().ShouldBe("GBP");
    }

    [Fact]
    public async Task Choosing_another_country_applies_its_habits()
    {
        using var admin = await factory.AdminClientAsync();

        // "Use the usual settings for Germany", then save.
        var germany = await admin.GetAsync("/api/settings/regional/defaults?country=de", Ct).OkAsync();
        germany["currency"]!.GetValue<string>().ShouldBe("EUR");
        germany["numberFormat"]!.GetValue<string>().ShouldBe("european");
        germany["dateFormat"]!.GetValue<string>().ShouldBe("DD.MM.YYYY");
        var saved = await admin.PutAsJsonAsync("/api/settings/regional", germany, Ct).OkAsync();
        saved["timeZone"]!.GetValue<string>().ShouldBe("Europe/Berlin");

        // Back to the United Kingdom.
        var uk = await admin.GetAsync("/api/settings/regional/defaults?country=GB", Ct).OkAsync();
        (await admin.PutAsJsonAsync("/api/settings/regional", uk, Ct).OkAsync())["currency"]!.GetValue<string>().ShouldBe("GBP");
    }

    [Fact]
    public async Task Anyone_signed_in_reads_the_setting_but_only_settings_managers_change_it()
    {
        var (receptionist, _, _) = await factory.UserClientAsync("Receptionist", "ca");
        using var _1 = receptionist;

        var current = (await receptionist.GetAsync("/api/settings/regional", Ct).OkAsync())["settings"]!;
        await receptionist.PutAsJsonAsync("/api/settings/regional", current, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await receptionist.GetAsync("/api/settings/regional/defaults?country=US", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
    }
}
