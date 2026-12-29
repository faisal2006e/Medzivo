using MediCore.Application.Common.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace MediCore.Infrastructure.Persistence;

/// <summary>Lets <c>dotnet ef</c> build the model without starting the API.</summary>
internal sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<AppDbContext>
{
    public AppDbContext CreateDbContext(string[] args)
    {
        var connectionString = Environment.GetEnvironmentVariable("MediCore_DESIGN_CONNECTION")
            ?? "Host=localhost;Port=5544;Database=medicore;Username=medicore";
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(connectionString, sql => sql.MigrationsHistoryTable("__EFMigrationsHistory"))
            .Options;
        return new AppDbContext(options, new DesignTimeUser(), TimeProvider.System, new BranchScope());
    }

    private sealed class DesignTimeUser : ICurrentUser
    {
        public int? UserId => null;
        public string? UserName => "design-time";
        public bool IsAuthenticated => false;
        public string? IpAddress => null;
        public string? UserAgent => null;
        public string? CorrelationId => null;
    }
}
