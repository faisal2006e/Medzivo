using MediCore.Application.Features.Identity;
using MediCore.Domain.Common;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace MediCore.IntegrationTests;

/// <summary>
/// The "last active Super Admin" rule (docs/06 §5.2). Through the API it cannot be reached — only
/// a Super Admin may change a Super Admin and nobody may change themselves, so another active Super
/// Admin always exists — which is exactly why it is kept as defence in depth and tested here, as a
/// system actor with Super Admin rights acting on the only active Super Admin.
/// </summary>
public sealed class UserGuardTests(TestDatabase database)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_only_active_super_admin_cannot_be_deactivated_deleted_or_demoted()
    {
        await using var scope = database.Scope(userId: null);
        scope.Get<TestCurrentUser>().Permissions = TestCurrentUser.SuperAdmin;
        var users = scope.Get<UserService>();
        var doctorRoleId = await scope.Db().Roles.Where(r => r.Name == "Doctor").Select(r => r.Id).SingleAsync(Ct);
        var admin = await users.GetAsync(1, Ct);

        (await Should.ThrowAsync<BusinessRuleException>(() => users.DeactivateAsync(1, Ct))).Code.ShouldBe(ErrorCodes.LastSuperAdmin);
        (await Should.ThrowAsync<BusinessRuleException>(() => users.DeleteAsync(1, Ct))).Code.ShouldBe(ErrorCodes.LastSuperAdmin);
        (await Should.ThrowAsync<BusinessRuleException>(() => users.UpdateAsync(1, new UpdateUserRequest(admin.FullName, admin.Email, doctorRoleId, null, true, [], admin.RowVersion), Ct)))
            .Code.ShouldBe(ErrorCodes.LastSuperAdmin);
    }
}
