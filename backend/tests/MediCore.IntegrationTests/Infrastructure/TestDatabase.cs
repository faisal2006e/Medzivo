using MediCore.Application;
using MediCore.Application.Common.Abstractions;
using MediCore.Infrastructure;
using MediCore.Infrastructure.Persistence;
using Npgsql;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace MediCore.IntegrationTests.Infrastructure;

/// <summary>
/// A throwaway PostgreSQL database per test assembly: created and migrated with the real
/// migrations, seeded with the real seeder, dropped at the end. The server comes from
/// MEDICORE_TEST_DB (CI: a PostgreSQL service container), else the local development cluster (.local, port 5544).
/// </summary>
public sealed class TestDatabase : IAsyncLifetime
{
    public const string DefaultServer = "Host=localhost;Port=5544;Username=medicore;Password=medicore-dev-only;Maximum Pool Size=8";
    public const string SuperAdminPassword = "Admin@12345";

    private ServiceProvider? _services;

    public TestDatabase()
    {
        var server = Environment.GetEnvironmentVariable("MEDICORE_TEST_DB") is { Length: > 0 } configured ? configured : DefaultServer;
        ConnectionString = new NpgsqlConnectionStringBuilder(server) { Database = $"medicore_it_{Guid.NewGuid():N}" }.ConnectionString;
    }

    public string ConnectionString { get; }

    public IServiceProvider Services => _services ?? throw new InvalidOperationException("The database is not initialised yet.");

    public async ValueTask InitializeAsync()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Default"] = ConnectionString,
                ["Jwt:SigningKey"] = "integration-tests-signing-key-0123456789abcdef",
                ["Seed:SuperAdmin:Password"] = SuperAdminPassword,
                ["Seed:RequireMfaForPrivileged"] = "false",
                ["PasswordHashing:MemoryKib"] = "1024",
                ["PasswordHashing:Iterations"] = "1",
                ["PasswordHashing:Parallelism"] = "1",
            })
            .Build();

        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.Warning));
        services.AddApplication();
        services.AddInfrastructure(configuration);
        services.AddScoped<TestCurrentUser>();
        services.AddScoped<MediCore.Application.Features.Portal.ICurrentPatient, NoPatient>();
        services.AddScoped<ICurrentUser>(sp => sp.GetRequiredService<TestCurrentUser>());

        // Tests may pin the caller's permissions (e.g. a system actor with Super Admin rights).
        services.AddScoped<ICurrentPermissions>(sp => new OverridablePermissions(
            sp.GetRequiredService<TestCurrentUser>(),
            ActivatorUtilities.CreateInstance<MediCore.Infrastructure.Identity.CurrentPermissions>(sp)));
        _services = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true, ValidateOnBuild = true });

        await _services.InitializeDatabaseAsync(migrate: true);
    }

    /// <summary>A DI scope acting as <paramref name="userId"/> (default: the seeded Super Admin, id 1).</summary>
    public AsyncServiceScope Scope(int? userId = 1)
    {
        var scope = Services.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TestCurrentUser>().UserId = userId;
        return scope;
    }

    public async ValueTask DisposeAsync()
    {
        if (_services is not null)
        {
            await _services.DisposeAsync();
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
}

public sealed class TestCurrentUser : ICurrentUser
{
    public int? UserId { get; set; }
    public string? UserName { get; set; } = "integration-test";
    public bool IsAuthenticated => UserId is not null;
    public string? IpAddress => "127.0.0.1";
    public string? UserAgent => "MediCore.IntegrationTests";
    public string? CorrelationId { get; set; } = Guid.NewGuid().ToString("N");

    /// <summary>When set, the caller's permissions are exactly these (bypassing the database lookup).</summary>
    public RolePermissionSet? Permissions { get; set; }

    public static RolePermissionSet SuperAdmin { get; } = new(0, "Super Admin", true, new HashSet<string>(StringComparer.Ordinal));
}

public sealed class OverridablePermissions(TestCurrentUser user, ICurrentPermissions real) : ICurrentPermissions
{
    public Task<RolePermissionSet> GetAsync(CancellationToken cancellationToken = default) =>
        user.Permissions is { } pinned ? Task.FromResult(pinned) : real.GetAsync(cancellationToken);
}

public static class ScopeExtensions
{
    public static AppDbContext Db(this AsyncServiceScope scope) => scope.ServiceProvider.GetRequiredService<AppDbContext>();

    public static T Get<T>(this AsyncServiceScope scope)
        where T : notnull => scope.ServiceProvider.GetRequiredService<T>();

    /// <summary>Unique text for test data so tests sharing the database never collide.</summary>
    public static string Unique(string prefix) => $"{prefix}{Guid.NewGuid():N}"[..Math.Min(prefix.Length + 12, 40)];

    public static Task<int> CountAsync<T>(this IQueryable<T> query) => EntityFrameworkQueryableExtensions.CountAsync(query);
}

/// <summary>Nobody is on the patient portal here.</summary>
public sealed class NoPatient : MediCore.Application.Features.Portal.ICurrentPatient
{
    public int? PatientId => null;

    public int? AccountId => null;
}
