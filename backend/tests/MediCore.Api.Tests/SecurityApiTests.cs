using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// The Phase 7 security checks over HTTP (docs/19): sessions that end when they should, tokens
/// that cannot be forged or replayed, the rate limit, the headers on every kind of response, and
/// one user's records out of another's reach.
/// </summary>
public sealed class SecurityApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private const string SigningKey = "api-tests-signing-key-0123456789abcdef0123456789";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Signing_out_ends_the_access_token_at_once_not_when_it_expires()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;
        await client.GetAsync("/api/auth/me", Ct).OkAsync();

        using (var loggedOut = await client.PostAsync("/api/auth/logout", null, Ct))
        {
            loggedOut.StatusCode.ShouldBe(HttpStatusCode.NoContent);
        }

        // The bearer token has 15 minutes left, but its session is gone (ASVS 3.3.1).
        await client.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
    }

    [Fact]
    public async Task A_replayed_refresh_token_also_ends_the_access_tokens_of_its_session()
    {
        var (client, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;
        using var first = await client.PostAsync("/api/auth/refresh", null, Ct);
        var consumed = first.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("medicore_rt=", StringComparison.Ordinal)).Split(';')[0];
        client.UseToken((await first.EnvelopeAsync())["response"]!["accessToken"]!.GetValue<string>());
        await client.PostAsync("/api/auth/refresh", null, Ct).OkAsync();

        using var thief = factory.NewClient();
        thief.DefaultRequestHeaders.Add("Cookie", consumed);
        await thief.PostAsync("/api/auth/refresh", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionRevoked);

        await client.GetAsync("/api/auth/me", Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.Unauthorized);
    }

    [Fact]
    public async Task A_session_ends_after_thirty_days_however_often_it_is_refreshed()
    {
        var (client, userId, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = client;
        await client.PostAsync("/api/auth/refresh", null, Ct).OkAsync();

        // Thirty-one days ago, as far as the session's first sign-in is concerned.
        await ExecuteSqlAsync("UPDATE \"RefreshTokens\" SET \"CreatedAt\" = \"CreatedAt\" - interval '31 days' WHERE \"UserId\" = @user", new NpgsqlParameter("user", userId));

        await client.PostAsync("/api/auth/refresh", null, Ct).FailAsync(HttpStatusCode.Unauthorized, ErrorCodes.SessionExpired);
        (await ScalarAsync("SELECT COUNT(*) FROM \"RefreshTokens\" WHERE \"UserId\" = @user AND \"RevokedReason\" = 'SessionMaxAge'", new NpgsqlParameter("user", userId)))
            .ShouldBeGreaterThan(0);
    }

    [Fact]
    public async Task Forged_tampered_expired_and_sessionless_tokens_are_refused()
    {
        var now = DateTime.UtcNow;
        var genuine = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(SigningKey)), SecurityAlgorithms.HmacSha256);
        var forged = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes("somebody-elses-key-0123456789abcdef0123456789")), SecurityAlgorithms.HmacSha256);

        string Token(SigningCredentials? credentials, string issuer = "medicore", string audience = "medicore", DateTime? expires = null, bool withSession = true)
        {
            var claims = new Dictionary<string, object> { ["sub"] = "1", ["name"] = "admin", ["role"] = "1", ["stamp"] = "x" };
            if (withSession)
            {
                claims["sid"] = Guid.NewGuid().ToString("N");
            }

            var ends = expires ?? now.AddMinutes(10);
            return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = issuer,
                Audience = audience,
                IssuedAt = ends.AddMinutes(-15),
                NotBefore = ends.AddMinutes(-15),
                Expires = ends,
                Claims = claims,
                SigningCredentials = credentials,
            });
        }

        var refused = new Dictionary<string, string>
        {
            ["signed with another key"] = Token(forged),
            ["not signed at all (alg none)"] = Token(null),
            ["from another issuer"] = Token(genuine, issuer: "someone-else"),
            ["for another audience"] = Token(genuine, audience: "someone-else"),
            ["expired"] = Token(genuine, expires: now.AddMinutes(-5)),
            ["without a session"] = Token(genuine, withSession: false),
            ["for a session that never existed"] = Token(genuine),
        };

        using var client = factory.NewClient();
        foreach (var (what, token) in refused)
        {
            client.UseToken(token);
            using var response = await client.GetAsync("/api/auth/me", Ct);
            response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized, what);
        }
    }

    [Fact]
    public async Task The_rate_limit_answers_429_with_when_to_try_again()
    {
        using var limited = factory.WithSettings(new Dictionary<string, string?>
        {
            ["Security:RateLimit:Burst"] = "3",
            ["Security:RateLimit:PerSecond"] = "1",
        });
        using var client = limited.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });

        var statuses = new List<HttpStatusCode>();
        HttpResponseMessage? refused = null;
        for (var i = 0; i < 6 && refused is null; i++)
        {
            var response = await client.GetAsync("/api/public/regional", Ct);
            statuses.Add(response.StatusCode);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                refused = response;
            }
            else
            {
                response.Dispose();
            }
        }

        refused.ShouldNotBeNull($"statuses: {string.Join(", ", statuses)}");
        using (refused)
        {
            int.Parse(refused.Headers.GetValues("Retry-After").Single(), CultureInfo.InvariantCulture).ShouldBeGreaterThan(0);
            var body = await refused.EnvelopeAsync();
            body["errors"]!["code"]!.GetValue<string>().ShouldBe(ErrorCodes.RateLimited);
            body["errors"]!["meta"]!["retryAfterSeconds"]!.GetValue<int>().ShouldBeGreaterThan(0);
        }

        // Health checks are never limited: a load balancer polling them cannot lock the clinic out.
        for (var i = 0; i < 10; i++)
        {
            using var health = await client.GetAsync("/health/live", Ct);
            health.StatusCode.ShouldBe(HttpStatusCode.OK);
        }
    }

    [Fact]
    public async Task Every_kind_of_response_carries_the_security_headers_in_production()
    {
        var webRoot = Path.Combine(Path.GetTempPath(), "medicore-webroot", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(webRoot, "assets"));
        await File.WriteAllTextAsync(Path.Combine(webRoot, "index.html"), "<!doctype html><title>Medzivo</title><div id=\"root\"></div>", Ct);
        await File.WriteAllTextAsync(Path.Combine(webRoot, "assets", "app-1a2b3c.js"), "console.log('app');", Ct);
        Directory.CreateDirectory(Path.Combine(factory.MediaRoot, "products"));
        await File.WriteAllBytesAsync(Path.Combine(factory.MediaRoot, "products", "tea.png"), [0x89, 0x50, 0x4E, 0x47], Ct);
        try
        {
            using var production = factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Production");
                builder.UseSetting(WebHostDefaults.WebRootKey, webRoot);
            });

            // HSTS is not sent to localhost; a clinic's own host name gets it.
            using var client = production.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://pos.clinic.example"), AllowAutoRedirect = false });

            foreach (var path in new[] { "/", "/patients", "/reports/consultations-daily?preset=today" })
            {
                using var page = await client.GetAsync(path, Ct);
                page.StatusCode.ShouldBe(HttpStatusCode.OK, path);
                page.Content.Headers.ContentType!.MediaType.ShouldBe("text/html", path);
                var csp = Header(page, "Content-Security-Policy");
                foreach (var directive in new[] { "default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'" })
                {
                    csp.ShouldContain(directive, Case.Sensitive, path);
                }

                csp.ShouldNotContain("unsafe-eval");
                Header(page, "Strict-Transport-Security").ShouldContain("max-age=");
                CommonHeaders(page, path);
            }

            using (var script = await client.GetAsync("/assets/app-1a2b3c.js", Ct))
            {
                script.StatusCode.ShouldBe(HttpStatusCode.OK);
                CommonHeaders(script, "a script");
            }

            using (var image = await client.GetAsync("/media/products/tea.png", Ct))
            {
                image.StatusCode.ShouldBe(HttpStatusCode.OK);
                image.Headers.CacheControl!.ToString().ShouldContain("immutable");
                CommonHeaders(image, "an uploaded image");
            }

            using (var api = await client.GetAsync("/api/nothing-here", Ct))
            {
                api.StatusCode.ShouldBe(HttpStatusCode.NotFound);
                Header(api, "Content-Security-Policy").ShouldBe("default-src 'none'; frame-ancestors 'none'");
                api.Headers.CacheControl!.NoStore.ShouldBeTrue();
                api.Content.Headers.ContentDisposition!.DispositionType.ShouldBe("attachment");
                CommonHeaders(api, "an API answer");
            }

            using (var health = await client.GetAsync("/health/ready", Ct))
            {
                health.StatusCode.ShouldBe(HttpStatusCode.OK);
                health.Headers.CacheControl!.NoStore.ShouldBeTrue();
                CommonHeaders(health, "a health check");
            }

            // No development surfaces in production.
            foreach (var path in new[] { "/openapi/v1.json", "/scalar/v1" })
            {
                using var dev = await client.GetAsync(path, Ct);
                (await dev.Content.ReadAsStringAsync(Ct)).ShouldNotContain("openapi", Case.Insensitive, path);
            }

            // Only GET and HEAD reach the web app; anything else is not served.
            using var trace = await client.SendAsync(new HttpRequestMessage(HttpMethod.Trace, "/"), Ct);
            trace.StatusCode.ShouldNotBe(HttpStatusCode.OK);
        }
        finally
        {
            Directory.Delete(webRoot, recursive: true);
        }
    }

    [Fact]
    public void The_development_signing_key_cannot_start_the_api_outside_development()
    {
        using var production = factory.WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:SigningKey"] = "development-only-signing-key-change-me-0123456789abcdef",
            }));
        });

        var failure = Should.Throw<Exception>(() => production.CreateClient());
        (failure.GetBaseException().Message + failure.Message).ShouldContain("development key");
    }

    [Theory]
    [InlineData("password1")]
    [InlineData("Qwerty123")]
    [InlineData("Summer2026")]
    public async Task A_breached_password_or_one_holding_the_username_is_refused_when_it_is_set(string common)
    {
        using var admin = await factory.AdminClientAsync();
        var roleId = await admin.RoleIdAsync("Receptionist");
        var username = "till" + Tag()[..6];

        var tooCommon = await admin.PostAsJsonAsync("/api/users", new { username, fullName = "Desk user", password = common, allBranches = true, roleId, mustChangePassword = false }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.PasswordPolicy);
        tooCommon["errors"]!["fields"]!["password"]![0]!.GetValue<string>().ShouldContain("common");

        var withName = await admin.PostAsJsonAsync("/api/users", new { username, fullName = "Desk user", password = $"{username.ToUpperInvariant()}-2468", allBranches = true, roleId, mustChangePassword = false }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.PasswordPolicy);
        withName["errors"]!["fields"]!["password"]![0]!.GetValue<string>().ShouldContain("username");
    }

    private static void CommonHeaders(HttpResponseMessage response, string what)
    {
        Header(response, "X-Content-Type-Options").ShouldBe("nosniff", what);
        Header(response, "X-Frame-Options").ShouldBe("DENY", what);
        Header(response, "Referrer-Policy").ShouldBe("strict-origin-when-cross-origin", what);
        Header(response, "Permissions-Policy").ShouldContain("camera=()", Case.Sensitive, what);
        Header(response, "Cross-Origin-Opener-Policy").ShouldBe("same-origin", what);
        response.Headers.Contains("Server").ShouldBeFalse(what);
        response.Headers.Contains("X-Powered-By").ShouldBeFalse(what);
    }

    private static string Header(HttpResponseMessage response, string name) =>
        response.Headers.TryGetValues(name, out var values) || response.Content.Headers.TryGetValues(name, out values)
            ? string.Join(", ", values)
            : throw new ShouldAssertException($"No {name} header on {response.RequestMessage?.RequestUri}.");

    private async Task ExecuteSqlAsync(string sql, params NpgsqlParameter[] parameters)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Parameters.AddRange(parameters);
        await command.ExecuteNonQueryAsync(Ct);
    }

    private async Task<int> ScalarAsync(string sql, params NpgsqlParameter[] parameters)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Parameters.AddRange(parameters);
        return Convert.ToInt32(await command.ExecuteScalarAsync(Ct), System.Globalization.CultureInfo.InvariantCulture);
    }
}
