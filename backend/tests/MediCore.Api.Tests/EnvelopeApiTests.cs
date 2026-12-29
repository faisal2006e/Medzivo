using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>Every failure path answers with the envelope and a real status code (docs/04 §1).</summary>
public sealed class EnvelopeApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Health_endpoints_are_anonymous()
    {
        using var client = factory.NewClient();
        (await client.GetAsync("/health/live", Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await client.GetAsync("/health/ready", Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
    }

    [Fact]
    public async Task An_unknown_api_route_is_an_envelope_404() =>
        await factory.NewClient().GetAsync("/api/does-not-exist", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);

    [Fact]
    public async Task No_token_is_an_envelope_401()
    {
        using var response = await factory.NewClient().GetAsync("/api/users", Ct);
        response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        response.Headers.WwwAuthenticate.ToString().ShouldContain("Bearer");
        (await response.EnvelopeAsync())["errors"]!["code"]!.GetValue<string>().ShouldBe(ErrorCodes.Unauthorized);
    }

    [Fact]
    public async Task A_garbage_token_is_an_envelope_401()
    {
        using var client = factory.NewClient();
        client.UseToken("not-a-jwt");
        await client.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
    }

    [Fact]
    public async Task A_missing_permission_is_an_envelope_403_naming_it()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;

        var body = await client.GetAsync("/api/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        body["errors"]!["meta"]!["requiredPermissions"]!.AsArray().Select(p => p!.GetValue<string>()).ShouldBe(["User.View"]);
    }

    [Fact]
    public async Task Malformed_json_is_a_400_not_a_disguised_success()
    {
        using var client = factory.NewClient();
        var body = await client.PostAsync("/api/auth/login", HttpClientExtensions.Json("""{"username":"admin" """), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        body["errors"]!["fields"]!["body"]!.AsArray().Select(m => m!.GetValue<string>()).ShouldBe(["The request body is not valid JSON."]);
        body.ToJsonString().ShouldNotContain("LineNumber");
    }

    [Fact]
    public async Task Missing_fields_are_camel_case_field_errors()
    {
        var body = await factory.NewClient().PostAsync("/api/auth/login", HttpClientExtensions.Json("{}"), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        body["errors"]!["fields"]!.AsObject().Select(f => f.Key).Order().ShouldBe(["password", "username"]);
    }

    [Fact]
    public async Task Fluent_validation_failures_are_field_errors()
    {
        using var admin = await factory.AdminClientAsync();
        var body = await admin.PostAsJsonAsync("/api/users", new { username = "x!", fullName = "", password = "Secret-2468", allBranches = true, roleId = 0 }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        var fields = body["errors"]!["fields"]!.AsObject().Select(f => f.Key).ToList();
        fields.ShouldContain("username");
        fields.ShouldContain("fullName");
        fields.ShouldContain("roleId");
    }

    [Fact]
    public async Task A_wrongly_typed_value_names_the_field_without_parser_details()
    {
        using var admin = await factory.AdminClientAsync();
        var body = await admin.PostAsync("/api/users", HttpClientExtensions.Json("""{"username":"typed","fullName":"T","password":"Secret-2468","roleId":"abc"}"""), Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        body["errors"]!["fields"]!["roleId"]!.AsArray().Single()!.GetValue<string>().ShouldBe("The value has the wrong type or format.");
    }

    [Fact]
    public async Task A_duplicate_is_a_409_with_the_clashing_field()
    {
        using var admin = await factory.AdminClientAsync();
        var roleId = await admin.RoleIdAsync("Receptionist");
        var username = "dup" + Guid.NewGuid().ToString("N")[..8];
        await admin.PostAsJsonAsync("/api/users", new { username, fullName = "One", password = "Secret-2468", allBranches = true, roleId }, Ct).OkAsync(HttpStatusCode.Created);

        var body = await admin.PostAsJsonAsync("/api/users", new { username = username.ToUpperInvariant(), fullName = "Two", password = "Secret-2468", allBranches = true, roleId }, Ct)
            .FailAsync(HttpStatusCode.Conflict, ErrorCodes.Duplicate);
        body["errors"]!["fields"]!["username"].ShouldNotBeNull();
    }

    [Fact]
    public async Task A_stale_row_version_is_a_409()
    {
        using var admin = await factory.AdminClientAsync();
        var roleId = await admin.RoleIdAsync("Receptionist");
        var user = await admin.PostAsJsonAsync("/api/users", new { username = "rv" + Guid.NewGuid().ToString("N")[..8], fullName = "Versioned", password = "Secret-2468", allBranches = true, roleId }, Ct)
            .OkAsync(HttpStatusCode.Created);
        var id = user["id"]!.GetValue<int>();
        var staleVersion = user["rowVersion"]!.GetValue<string>();

        await admin.PutAsJsonAsync($"/api/users/{id}", new { fullName = "First edit", allBranches = true, roleId, rowVersion = staleVersion }, Ct).OkAsync();
        await admin.PutAsJsonAsync($"/api/users/{id}", new { fullName = "Second edit", allBranches = true, roleId, rowVersion = staleVersion }, Ct)
            .FailAsync(HttpStatusCode.Conflict, ErrorCodes.ConcurrencyConflict);
    }

    [Fact]
    public async Task A_business_rule_is_a_422()
    {
        using var admin = await factory.AdminClientAsync();
        await admin.PostAsync("/api/users/1/deactivate", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);
    }

    [Fact]
    public async Task Responses_carry_security_headers_and_echo_the_correlation_id()
    {
        using var client = factory.NewClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.Add("X-Correlation-Id", "test-correlation-0001");
        using var response = await client.SendAsync(request, Ct);

        response.Headers.GetValues("X-Correlation-Id").Single().ShouldBe("test-correlation-0001");
        response.Headers.GetValues("X-Content-Type-Options").Single().ShouldBe("nosniff");
        response.Headers.GetValues("X-Frame-Options").Single().ShouldBe("DENY");
        response.Headers.GetValues("Referrer-Policy").Single().ShouldBe("strict-origin-when-cross-origin");
        response.Headers.GetValues("Content-Security-Policy").Single().ShouldContain("frame-ancestors 'none'");
    }

    [Fact]
    public async Task The_trace_id_in_an_error_is_the_correlation_id()
    {
        using var client = factory.NewClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/users");
        request.Headers.Add("X-Correlation-Id", "trace-me-please-42");
        using var response = await client.SendAsync(request, Ct);

        (await response.EnvelopeAsync())["errors"]!["traceId"]!.GetValue<string>().ShouldBe("trace-me-please-42");
    }

    [Fact]
    public async Task Decimals_and_dates_use_the_wire_conventions()
    {
        using var admin = await factory.AdminClientAsync();
        var patient = await PatientAsync(admin);
        var measured = await admin.PostAsJsonAsync("/api/vitals", new { patientId = Id(patient), temperatureC = "37.8" }, Ct).OkAsync();
        measured[0]!["temperatureC"]!.GetValue<string>().ShouldBe("37.8");

        var me = await admin.GetAsync("/api/users/1", Ct).OkAsync();
        me["createdAt"]!.GetValue<string>().ShouldMatch(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$");
    }
}
