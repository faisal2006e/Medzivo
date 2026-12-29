using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.People;
using MediCore.Domain.Settings;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace MediCore.IntegrationTests;

/// <summary>Integrity rules that live in the database (docs/03 §6) and how they surface to callers.</summary>
public sealed class PersistenceRulesTests(TestDatabase database)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_soft_deleted_code_can_be_reused()
    {
        var code = ScopeExtensions.Unique("E")[..12];
        await using (var scope = database.Scope())
        {
            var employee = new Employee(code, "First holder");
            scope.Db().Employees.Add(employee);
            await scope.Db().SaveChangesAsync(Ct);
            scope.Db().Employees.Remove(employee);
            await scope.Db().SaveChangesAsync(Ct);
        }

        await using (var scope = database.Scope())
        {
            scope.Db().Employees.Add(new Employee(code, "Second holder"));
            await Should.NotThrowAsync(() => scope.Db().SaveChangesAsync(Ct));
        }
    }

    [Fact]
    public async Task A_duplicate_username_race_is_a_conflict_on_the_username_field()
    {
        var username = ScopeExtensions.Unique("race");
        await using var first = database.Scope();
        await using var second = database.Scope();
        var roleId = await first.Db().Roles.Where(r => r.Name == "Receptionist").Select(r => r.Id).SingleAsync(Ct);

        first.Db().Users.Add(new User(username, "One", null, "h", roleId, null, false));
        second.Db().Users.Add(new User(username.ToUpperInvariant(), "Two", null, "h", roleId, null, false));
        await first.Db().SaveChangesAsync(Ct);

        var ex = await Should.ThrowAsync<ConflictException>(() => second.Db().SaveChangesAsync(Ct));
        ex.Code.ShouldBe(ErrorCodes.Duplicate);
        ex.Fields!.ShouldContainKey("username");
    }

    [Fact]
    public async Task A_stale_row_version_is_a_concurrency_conflict()
    {
        int userId;
        await using (var setup = database.Scope())
        {
            var roleId = await setup.Db().Roles.Where(r => r.Name == "Receptionist").Select(r => r.Id).SingleAsync(Ct);
            var user = new User(ScopeExtensions.Unique("rv"), "Row Version", null, "h", roleId, null, false);
            setup.Db().Users.Add(user);
            await setup.Db().SaveChangesAsync(Ct);
            userId = user.Id;
        }

        await using var alice = database.Scope();
        await using var bob = database.Scope();
        var hers = await alice.Db().Users.SingleAsync(u => u.Id == userId, Ct);
        var his = await bob.Db().Users.SingleAsync(u => u.Id == userId, Ct);

        hers.UpdateProfile("Alice's edit", null, null);
        await alice.Db().SaveChangesAsync(Ct);

        his.UpdateProfile("Bob's edit", null, null);
        (await Should.ThrowAsync<ConflictException>(() => bob.Db().SaveChangesAsync(Ct))).Code.ShouldBe(ErrorCodes.ConcurrencyConflict);
    }

    [Fact]
    public async Task Only_one_default_location_can_exist()
    {
        await using var scope = database.Scope();
        scope.Db().Branches.Add(new Branch(ScopeExtensions.Unique("DF")[..10], "Second default", BranchType.Clinic, isDefault: true));

        (await Should.ThrowAsync<ConflictException>(() => scope.Db().SaveChangesAsync(Ct))).Code.ShouldBe(ErrorCodes.Duplicate);
    }

    [Fact]
    public async Task There_is_one_system_default_per_preference_key()
    {
        var key = "grid:" + ScopeExtensions.Unique("k");
        await using (var scope = database.Scope())
        {
            scope.Db().UserPreferences.Add(new UserPreference(null, key, "{}", DateTime.UtcNow));
            await scope.Db().SaveChangesAsync(Ct);
        }

        await using (var scope = database.Scope())
        {
            scope.Db().UserPreferences.Add(new UserPreference(null, key, "{}", DateTime.UtcNow));
            (await Should.ThrowAsync<ConflictException>(() => scope.Db().SaveChangesAsync(Ct))).Code.ShouldBe(ErrorCodes.Duplicate);
        }

        await using (var scope = database.Scope())
        {
            // …while every user may still have their own row for the same key.
            scope.Db().UserPreferences.Add(new UserPreference(1, key, "{}", DateTime.UtcNow));
            await Should.NotThrowAsync(() => scope.Db().SaveChangesAsync(Ct));
        }
    }

    [Fact]
    public async Task Timestamps_round_trip_as_utc()
    {
        await using var scope = database.Scope();
        var admin = await scope.Db().Users.AsNoTracking().SingleAsync(u => u.Id == 1, Ct);
        admin.CreatedAt.Kind.ShouldBe(DateTimeKind.Utc);
    }
}
