using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Microsoft.Extensions.Configuration;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// The real API over a throwaway PostgreSQL database (one per test class). The app migrates and
/// seeds it at startup exactly as in production.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string AdminPassword = "Admin@12345";
    public const string NewAdminPassword = "Owner@54321";

    private readonly Dictionary<string, string?> _settings;

    public ApiFactory()
    {
        var server = Environment.GetEnvironmentVariable("MEDICORE_TEST_DB") is { Length: > 0 } configured
            ? configured
            : "Host=localhost;Port=5544;Username=medicore;Password=medicore-dev-only;Maximum Pool Size=8";
        ConnectionString = new NpgsqlConnectionStringBuilder(server) { Database = $"medicore_api_{Guid.NewGuid():N}" }.ConnectionString;
        MediaRoot = Path.Combine(Path.GetTempPath(), "medicore-api-tests", Guid.NewGuid().ToString("N"));
        PrivateRoot = MediaRoot + "-private";
        _settings = new Dictionary<string, string?>
        {
            ["ConnectionStrings:Default"] = ConnectionString,
            ["Storage:Root"] = MediaRoot,
            ["Storage:PrivateRoot"] = PrivateRoot,
            ["Jwt:SigningKey"] = "api-tests-signing-key-0123456789abcdef0123456789",
            ["Seed:SuperAdmin:Password"] = AdminPassword,
            ["Seed:RequireMfaForPrivileged"] = "false",
            // Switched off in appsettings.json for now; what it does when it is on stays tested.
            ["Security:Authenticator:Enabled"] = "true",
            ["PasswordHashing:MemoryKib"] = "1024",
            ["PasswordHashing:Iterations"] = "1",
            ["PasswordHashing:Parallelism"] = "1",
            ["Security:LoginRateLimit:PermitLimit"] = "10000",
            ["Serilog:MinimumLevel:Default"] = "Warning",
        };
    }

    public string ConnectionString { get; }

    /// <summary>Uploaded files for this factory only (deleted with it).</summary>
    public string MediaRoot { get; }

    /// <summary>Private uploads (expense receipts) for this factory only, beside — never inside — the media folder.</summary>
    public string PrivateRoot { get; }

    /// <summary>The Super Admin's password after the first-login change (see <see cref="AdminClientAsync"/>).</summary>
    public string AdminCurrentPassword { get; private set; } = AdminPassword;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        // Appended after appsettings*.json, so these win (appsettings.json has empty secrets).
        builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(_settings));
    }

    /// <summary>The same database and settings plus overrides (e.g. the production login rate limit).</summary>
    public WebApplicationFactory<Program> WithSettings(IReadOnlyDictionary<string, string?> overrides) =>
        WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(overrides)));

    public HttpClient NewClient() => CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri("https://localhost"),
        HandleCookies = true,
        AllowAutoRedirect = false,
    });

    /// <summary>A client signed in as the Super Admin, whose seeded temporary password has been changed.</summary>
    public async Task<HttpClient> AdminClientAsync()
    {
        var client = NewClient();
        var session = await client.LoginAsync("admin", AdminCurrentPassword);
        if (session["user"]!["mustChangePassword"]!.GetValue<bool>())
        {
            var changed = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = AdminCurrentPassword, newPassword = NewAdminPassword });
            var body = await changed.EnvelopeAsync();
            changed.StatusCode.ShouldBe(HttpStatusCode.OK, body.ToJsonString());
            AdminCurrentPassword = NewAdminPassword;
            client.UseToken(body["response"]!["accessToken"]!.GetValue<string>());
        }

        return client;
    }

    /// <summary>Creates a user with the given role (as the Super Admin) and returns a client signed in as them.</summary>
    public async Task<(HttpClient Client, int UserId, string Username)> UserClientAsync(string roleName, string? usernamePrefix = null)
    {
        using var admin = await AdminClientAsync();
        var roleId = await admin.RoleIdAsync(roleName);
        var username = (usernamePrefix ?? "u") + Guid.NewGuid().ToString("N")[..10];
        var created = await admin.PostAsJsonAsync("/api/users", new { username, fullName = roleName + " User", password = "Secret-2468", allBranches = true, roleId, mustChangePassword = false });
        var body = await created.EnvelopeAsync();
        created.StatusCode.ShouldBe(HttpStatusCode.Created, body.ToJsonString());

        var client = NewClient();
        await client.LoginAsync(username, "Secret-2468");
        return (client, body["response"]!["id"]!.GetValue<int>(), username);
    }

    public new async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        foreach (var root in new[] { MediaRoot, PrivateRoot }.Where(Directory.Exists))
        {
            Directory.Delete(root, recursive: true);
        }

        NpgsqlConnection.ClearAllPools();
        var master = new NpgsqlConnectionStringBuilder(ConnectionString) { Database = "postgres" }.ConnectionString;
        await using var connection = new NpgsqlConnection(master);
        await connection.OpenAsync();
        var name = new NpgsqlConnectionStringBuilder(ConnectionString).Database;
        await using var command = connection.CreateCommand();
        command.CommandTimeout = 180;
        command.CommandText = $"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)";
        await command.ExecuteNonQueryAsync();
    }

    public ValueTask InitializeAsync() => ValueTask.CompletedTask;
}

public static class HttpClientExtensions
{
    public static void UseToken(this HttpClient client, string token) =>
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

    /// <summary>Logs in, keeps the refresh cookie in the client, sets the bearer token; returns the SessionDto.</summary>
    public static async Task<JsonNode> LoginAsync(this HttpClient client, string username, string password)
    {
        var response = await client.PostAsJsonAsync("/api/auth/login", new { username, password });
        var body = await response.EnvelopeAsync();
        response.StatusCode.ShouldBe(HttpStatusCode.OK, body.ToJsonString());
        var session = body["response"]!;
        client.UseToken(session["accessToken"]!.GetValue<string>());
        return session;
    }

    public static async Task<JsonNode> EnvelopeAsync(this HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        return string.IsNullOrWhiteSpace(text) ? new JsonObject() : JsonNode.Parse(text)!;
    }

    public static async Task<JsonNode> OkAsync(this Task<HttpResponseMessage> call, HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await call;
        var body = await response.EnvelopeAsync();
        response.StatusCode.ShouldBe(expected, body.ToJsonString());
        return body["response"]!;
    }

    public static async Task<JsonNode> FailAsync(this Task<HttpResponseMessage> call, HttpStatusCode expected, string code)
    {
        using var response = await call;
        var body = await response.EnvelopeAsync();
        response.StatusCode.ShouldBe(expected, body.ToJsonString());
        body["isSuccess"]!.GetValue<bool>().ShouldBeFalse();
        body["errors"]!["code"]!.GetValue<string>().ShouldBe(code);
        return body;
    }

    public static async Task<int> RoleIdAsync(this HttpClient admin, string roleName)
    {
        var lookup = await admin.GetAsync($"/api/roles/lookup?search={Uri.EscapeDataString(roleName)}&pageSize=50").OkAsync();
        return int.Parse(lookup["items"]!.AsArray().First(i => i!["label"]!.GetValue<string>() == roleName)!["value"]!.GetValue<string>(), System.Globalization.CultureInfo.InvariantCulture);
    }

    public static StringContent Json(string json) => new(json, System.Text.Encoding.UTF8, "application/json");

    public static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);
}
