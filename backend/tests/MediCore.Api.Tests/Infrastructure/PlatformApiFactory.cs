using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Application.Common.Abstractions;
using MediCore.Infrastructure.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// The real API as MediCore runs it (docs/20): many clinics, each at <c>{code}.medicore.test</c> with a
/// database of its own, and the admin portal at <c>admin.medicore.test</c>. The platform and every
/// clinic's database are made for this factory and dropped with it.
/// </summary>
public class PlatformApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string Domain = "medicore.test";
    public const string OwnerEmail = "owner@medicore.test";
    public const string OwnerFirstPassword = "First-Keeper-24680";
    public const string OwnerPassword = "Medzivo-Keeper-97531";
    public const string ClinicAdminPassword = "Clinic-Keeper-86420";

    private readonly Dictionary<string, string?> _settings;
    private readonly SemaphoreSlim _ownerLock = new(1, 1);
    private string? _ownerToken;

    public PlatformApiFactory()
    {
        var server = Environment.GetEnvironmentVariable("MEDICORE_TEST_DB") is { Length: > 0 } configured
            ? configured
            : "Host=localhost;Port=5544;Username=medicore;Password=medicore-dev-only;Maximum Pool Size=8";
        Prefix = $"medicore_pt_{Guid.NewGuid():N}";
        ServerConnection = server;
        MediaRoot = Path.Combine(Path.GetTempPath(), "medicore-platform-tests", Guid.NewGuid().ToString("N"));
        _settings = new Dictionary<string, string?>
        {
            ["Platform:Mode"] = "Multi",
            ["Platform:BaseDomain"] = Domain,
            ["Platform:ClinicDatabase"] = Prefix + "_{code}",
            ["Platform:SeedAdmin:Email"] = OwnerEmail,
            ["Platform:SeedAdmin:FullName"] = "Test Owner",
            ["Platform:SeedAdmin:Password"] = OwnerFirstPassword,
            ["ConnectionStrings:Default"] = new NpgsqlConnectionStringBuilder(server) { Database = Prefix + "_server" }.ConnectionString,
            ["ConnectionStrings:Platform"] = new NpgsqlConnectionStringBuilder(server) { Database = Prefix + "_platform" }.ConnectionString,
            ["Storage:Root"] = MediaRoot,
            ["Storage:PrivateRoot"] = MediaRoot + "-private",
            ["Storage:MoveJob"] = "false",
            ["Jwt:SigningKey"] = "platform-tests-signing-key-0123456789abcdef0123456789",
            ["Seed:RequireMfaForPrivileged"] = "false",
            // Switched off in appsettings.json for now; what it does when it is on stays tested.
            ["Security:Authenticator:Enabled"] = "true",
            ["PasswordHashing:MemoryKib"] = "1024",
            ["PasswordHashing:Iterations"] = "1",
            ["PasswordHashing:Parallelism"] = "1",
            ["Security:LoginRateLimit:PermitLimit"] = "10000",
            ["Security:SignUpRateLimit:PermitLimit"] = "10000",
            ["Serilog:MinimumLevel:Default"] = "Warning",
        };
    }

    /// <summary>Every database of this factory starts with it.</summary>
    public string Prefix { get; }

    public string ServerConnection { get; }

    public string MediaRoot { get; }

    /// <summary>The buckets storage connectors and clinics' own storage point at, kept in memory (docs/26 §8).</summary>
    public FakeObjectStorage Objects { get; } = new();

    /// <summary>The owner's authenticator secret, from their first sign-in.</summary>
    public string? OwnerSecret { get; private set; }

    public long OwnerLastStep { get; private set; }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(_settings));
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IObjectStorage>();
            services.AddSingleton<IObjectStorage>(Objects);
            ConfigureServices(services);
        });
    }

    /// <summary>More settings, for a factory that needs them (backups: a folder, and no background job).</summary>
    protected void Set(string key, string? value) => _settings[key] = value;

    /// <summary>Services a derived factory replaces — a fake destination, say — before the host starts.</summary>
    protected virtual void ConfigureServices(IServiceCollection services)
    {
    }

    /// <summary>A client for one address under the test domain: <c>admin</c>, <c>app</c> or a clinic's code.</summary>
    public HttpClient Client(string label) => CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri($"https://{label}.{Domain}"),
        HandleCookies = true,
        AllowAutoRedirect = false,
    });

    /// <summary>The code an authenticator shows for <paramref name="secret"/> at <paramref name="step"/> (now, when null).</summary>
    public static string CodeFor(string secret, long? step = null) =>
        AuthenticatorService.Code(AuthenticatorService.Base32Decode(secret), step ?? CurrentStep());

    public static long CurrentStep() => DateTimeOffset.UtcNow.ToUnixTimeSeconds() / AuthenticatorService.StepSeconds;

    /// <summary>
    /// A portal client signed in as the owner. The first time it sets up the authenticator and
    /// changes the one-time password; after that the same session is reused (a code works once).
    /// </summary>
    public async Task<HttpClient> OwnerAsync()
    {
        await _ownerLock.WaitAsync();
        try
        {
            if (_ownerToken is null)
            {
                using var admin = Client("admin");
                var step = await admin.PostAsJsonAsync("/api/platform/auth/login", new { email = OwnerEmail, password = OwnerFirstPassword }).OkAsync();
                step["step"]!.GetValue<string>().ShouldBe("setup");
                OwnerSecret = step["secret"]!.GetValue<string>();
                OwnerLastStep = CurrentStep();
                var session = await admin.PostAsJsonAsync("/api/platform/auth/setup", new { setupToken = step["setupToken"]!.GetValue<string>(), code = CodeFor(OwnerSecret, OwnerLastStep) }).OkAsync();
                admin.UseToken(session["accessToken"]!.GetValue<string>());
                var changed = await admin.PostAsJsonAsync("/api/platform/auth/change-password", new { currentPassword = OwnerFirstPassword, newPassword = OwnerPassword }).OkAsync();
                _ownerToken = changed["accessToken"]!.GetValue<string>();
            }

            var client = Client("admin");
            client.UseToken(_ownerToken);
            return client;
        }
        finally
        {
            _ownerLock.Release();
        }
    }

    /// <summary>Creates a clinic through the portal; returns its code and the Super Admin's one-time password.</summary>
    public async Task<(string Code, string OneTimePassword, JsonNode Clinic)> NewClinicAsync(string? code = null, string plan = "Pro", int trialDays = 14)
    {
        using var owner = await OwnerAsync();
        code ??= "s" + Guid.NewGuid().ToString("N")[..10];
        var planId = (await owner.GetAsync("/api/platform/plans").OkAsync()).AsArray().First(p => p!["name"]!.GetValue<string>() == plan)!["id"]!.GetValue<int>();
        var created = await owner.PostAsJsonAsync("/api/platform/clinics", new { code, name = $"Clinic {code}", planId, trialDays, contactName = "Test Contact" }).OkAsync(HttpStatusCode.Created);
        return (code, created["oneTimePassword"]!.GetValue<string>(), created["clinic"]!);
    }

    /// <summary>A client of the clinic, signed in as its Super Admin with the one-time password changed.</summary>
    public async Task<HttpClient> ClinicAdminAsync(string code, string oneTimePassword)
    {
        var client = Client(code);
        var session = await client.LoginAsync("admin", oneTimePassword);
        session["user"]!["mustChangePassword"]!.GetValue<bool>().ShouldBeTrue();
        var changed = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = oneTimePassword, newPassword = ClinicAdminPassword }).OkAsync();
        client.UseToken(changed["accessToken"]!.GetValue<string>());
        return client;
    }

    public new async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        foreach (var root in new[] { MediaRoot, MediaRoot + "-private" }.Where(Directory.Exists))
        {
            Directory.Delete(root, recursive: true);
        }

        NpgsqlConnection.ClearAllPools();
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(ServerConnection) { Database = "postgres" }.ConnectionString);
        await connection.OpenAsync();
        var names = new List<string>();
        await using (var find = new NpgsqlCommand("SELECT datname FROM pg_database WHERE starts_with(datname, @prefix)", connection))
        {
            find.Parameters.AddWithValue("prefix", Prefix);
            await using var reader = await find.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                names.Add(reader.GetString(0));
            }
        }

        foreach (var name in names)
        {
            await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)", connection) { CommandTimeout = 180 };
            await drop.ExecuteNonQueryAsync();
        }

        _ownerLock.Dispose();
    }

    public ValueTask InitializeAsync() => ValueTask.CompletedTask;
}
