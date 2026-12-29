using System.Text.Json;
using MediCore.Domain.Audit;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace MediCore.IntegrationTests;

/// <summary>BR-10: every change to an [Audited] entity writes its audit row in the same transaction.</summary>
public sealed class AuditTrailTests(TestDatabase database)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<List<AuditLog>> AuditFor(TestDatabase database, string entity, int id)
    {
        await using var scope = database.Scope();
        var recordId = id.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return await scope.Db().AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == entity && a.RecordId == recordId)
            .OrderBy(a => a.Id)
            .ToListAsync(Ct);
    }

    private static async Task<Branch> CreateBranchAsync(TestDatabase database, string code)
    {
        await using var scope = database.Scope();
        var branch = new Branch(code, "Branch " + code, BranchType.Laboratory);
        scope.Db().Branches.Add(branch);
        await scope.Db().SaveChangesAsync(Ct);
        return branch;
    }

    [Fact]
    public async Task Creating_an_audited_entity_writes_a_Created_row_with_its_new_key()
    {
        var code = ScopeExtensions.Unique("C")[..10];
        var branch = await CreateBranchAsync(database, code);

        var audit = (await AuditFor(database, nameof(Branch), branch.Id)).ShouldHaveSingleItem();
        audit.Action.ShouldBe(AuditActions.Created);
        audit.Module.ShouldBe("Branches");
        audit.UserId.ShouldBe(1);
        audit.CorrelationId.ShouldNotBeNullOrEmpty();
        audit.OldValues.ShouldBeNull();
        JsonDocument.Parse(audit.NewValues!).RootElement.GetProperty("code").GetString().ShouldBe(code);
    }

    [Fact]
    public async Task Updating_records_only_the_changed_fields_and_stamps_the_row()
    {
        var code = ScopeExtensions.Unique("U")[..10];
        var created = await CreateBranchAsync(database, code);

        await using (var scope = database.Scope())
        {
            var branch = await scope.Db().Branches.SingleAsync(l => l.Id == created.Id, Ct);
            branch.Update(code, "Renamed branch", BranchType.Laboratory, null, null);
            await scope.Db().SaveChangesAsync(Ct);
            branch.UpdatedAt.ShouldNotBeNull();
            branch.UpdatedBy.ShouldBe(1);
            branch.CreatedBy.ShouldBe(1);
        }

        var update = (await AuditFor(database, nameof(Branch), created.Id)).Single(a => a.Action == AuditActions.Updated);
        var before = JsonDocument.Parse(update.OldValues!).RootElement;
        var after = JsonDocument.Parse(update.NewValues!).RootElement;
        after.EnumerateObject().Select(p => p.Name).ShouldBe(["name"]);
        before.GetProperty("name").GetString().ShouldBe("Branch " + code);
        after.GetProperty("name").GetString().ShouldBe("Renamed branch");
    }

    [Fact]
    public async Task Soft_delete_keeps_the_row_hides_it_and_is_audited_as_Deleted()
    {
        var created = await CreateBranchAsync(database, ScopeExtensions.Unique("D")[..10]);

        await using (var scope = database.Scope())
        {
            var branch = await scope.Db().Branches.SingleAsync(l => l.Id == created.Id, Ct);
            scope.Db().Branches.Remove(branch);
            await scope.Db().SaveChangesAsync(Ct);
        }

        await using (var scope = database.Scope())
        {
            (await scope.Db().Branches.AnyAsync(l => l.Id == created.Id, Ct)).ShouldBeFalse();
            var row = await scope.Db().Branches.IgnoreQueryFilters().SingleAsync(l => l.Id == created.Id, Ct);
            row.IsDeleted.ShouldBeTrue();
            row.DeletedBy.ShouldBe(1);
            row.DeletedAt.ShouldNotBeNull();
        }

        (await AuditFor(database, nameof(Branch), created.Id)).Select(a => a.Action).ShouldBe([AuditActions.Created, AuditActions.Deleted]);
    }

    [Fact]
    public async Task A_rolled_back_change_leaves_no_audit_row()
    {
        var code = ScopeExtensions.Unique("R")[..10];
        await using (var scope = database.Scope())
        {
            var db = scope.Db();
            await using var transaction = await db.Database.BeginTransactionAsync(Ct);
            db.Branches.Add(new Branch(code, "Rolled back", BranchType.Clinic));
            await db.SaveChangesAsync(Ct);
            await transaction.RollbackAsync(Ct);
        }

        await using var check = database.Scope();
        (await check.Db().Branches.IgnoreQueryFilters().AnyAsync(l => l.Code == code, Ct)).ShouldBeFalse();
        (await check.Db().AuditLogs.AnyAsync(a => a.EntityName == nameof(Branch) && a.NewValues!.Contains(code), Ct)).ShouldBeFalse();
    }

    [Fact]
    public async Task Secrets_never_reach_the_audit_log()
    {
        int userId;
        await using (var scope = database.Scope())
        {
            var role = await scope.Db().Roles.FirstAsync(r => r.Name == "Receptionist", Ct);
            var user = new User(ScopeExtensions.Unique("sec"), "Secret Holder", null, "$argon2id$v=19$THE-REAL-HASH", role.Id, null, false);
            scope.Db().Users.Add(user);
            await scope.Db().SaveChangesAsync(Ct);
            userId = user.Id;
        }

        var audit = (await AuditFor(database, nameof(User), userId)).ShouldHaveSingleItem();
        var values = JsonDocument.Parse(audit.NewValues!).RootElement;
        values.GetProperty("passwordHash").GetString().ShouldBe("***");
        values.GetProperty("securityStamp").GetString().ShouldBe("***");
        audit.NewValues!.ShouldNotContain("THE-REAL-HASH");
        values.TryGetProperty("failedLoginCount", out _).ShouldBeFalse("[NotAudited] bookkeeping is left out");

        // A flag whose NAME mentions a password is not a secret: its history stays readable.
        values.GetProperty("mustChangePassword").ValueKind.ShouldBe(JsonValueKind.False);
    }
}
