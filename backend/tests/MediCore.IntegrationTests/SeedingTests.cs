using MediCore.Application.Common.Security;
using MediCore.Domain.Identity;
using MediCore.Domain.Settings;
using MediCore.Infrastructure.Persistence.Seed;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace MediCore.IntegrationTests;

public sealed class SeedingTests(TestDatabase database)
{
    [Fact]
    public async Task The_seed_creates_the_documented_reference_data()
    {
        await using var scope = database.Scope();
        var db = scope.Db();

        (await db.Permissions.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(Permissions.All.Count);

        var roles = await db.Roles.Select(r => r.Name).ToListAsync(TestContext.Current.CancellationToken);
        DefaultRoles.All.Select(r => r.Name).ShouldAllBe(name => roles.Contains(name));

        var superAdmin = await db.Users.Include(u => u.Role).SingleAsync(u => u.Username == "admin", TestContext.Current.CancellationToken);
        superAdmin.Role.IsSuperAdmin.ShouldBeTrue();
        superAdmin.MustChangePassword.ShouldBeTrue();

        var main = await db.Branches.SingleAsync(l => l.IsDefault, TestContext.Current.CancellationToken);
        main.Code.ShouldBe("MAIN");

        (await db.DocumentSequences.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(Enum.GetValues<SequenceKind>().Length);
        (await db.Settings.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(3);
    }

    [Fact]
    public async Task Seeded_default_roles_carry_the_matrix_permissions()
    {
        await using var scope = database.Scope();
        var db = scope.Db();

        foreach (var definition in DefaultRoles.All)
        {
            var codes = await db.Roles.Where(r => r.Name == definition.Name)
                .SelectMany(r => r.Permissions.Select(p => p.Permission.Code))
                .ToListAsync(TestContext.Current.CancellationToken);
            codes.Order().ShouldBe(definition.Permissions.Order(), $"role {definition.Name}");
        }
    }

    [Fact]
    public async Task Seeding_again_changes_nothing()
    {
        int permissions, sequences, settings, superAdmins, branches;
        await using (var before = database.Scope())
        {
            var db = before.Db();
            permissions = await db.Permissions.CountAsync(TestContext.Current.CancellationToken);
            sequences = await db.DocumentSequences.CountAsync(TestContext.Current.CancellationToken);
            settings = await db.Settings.CountAsync(TestContext.Current.CancellationToken);
            superAdmins = await db.Users.CountAsync(u => u.Role.IsSystem && u.Role.Name == Role.SuperAdminName, TestContext.Current.CancellationToken);
            branches = await db.Branches.IgnoreQueryFilters().CountAsync(l => l.Code == "MAIN", TestContext.Current.CancellationToken);
        }

        await using (var again = database.Scope())
        {
            await again.Get<DatabaseSeeder>().SeedAsync(TestContext.Current.CancellationToken);
        }

        await using var after = database.Scope();
        var check = after.Db();
        (await check.Permissions.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(permissions);
        (await check.DocumentSequences.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(sequences);
        (await check.Settings.CountAsync(TestContext.Current.CancellationToken)).ShouldBe(settings);
        (await check.Users.CountAsync(u => u.Role.IsSystem && u.Role.Name == Role.SuperAdminName, TestContext.Current.CancellationToken)).ShouldBe(superAdmins);
        (await check.Branches.IgnoreQueryFilters().CountAsync(l => l.Code == "MAIN", TestContext.Current.CancellationToken)).ShouldBe(branches);
    }
}
