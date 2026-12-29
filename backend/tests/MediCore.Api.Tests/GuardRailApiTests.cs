using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;

namespace MediCore.Api.Tests;

/// <summary>docs/06-roles-permissions.md §5 guard rails, plus the anti-escalation rule.</summary>
public sealed class GuardRailApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_super_admin_role_is_read_only()
    {
        using var admin = await factory.AdminClientAsync();
        var superAdminRoleId = await admin.RoleIdAsync("Super Admin");

        await admin.PutAsJsonAsync($"/api/roles/{superAdminRoleId}", new { name = "Renamed", description = "x" }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
        await admin.PutAsJsonAsync($"/api/roles/{superAdminRoleId}/permissions", new { permissionCodes = Array.Empty<string>() }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
        await admin.DeleteAsync($"/api/roles/{superAdminRoleId}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.SystemRecord);
    }

    [Fact]
    public async Task Only_a_super_admin_can_assign_the_super_admin_role_or_touch_a_super_admin()
    {
        var (admin, _, _) = await factory.UserClientAsync("Clinic Admin");
        using var _1 = admin;

        (await admin.GetAsync("/api/roles/lookup?pageSize=100", Ct).OkAsync())["items"]!.AsArray()
            .ShouldNotContain(i => i!["label"]!.GetValue<string>() == "Super Admin");

        using var root = await factory.AdminClientAsync();
        var superAdminRoleId = await root.RoleIdAsync("Super Admin");
        await admin.PostAsJsonAsync("/api/users", new { username = "sa" + Guid.NewGuid().ToString("N")[..8], fullName = "Nope", password = "Secret-2468", allBranches = true, roleId = superAdminRoleId }, Ct)
            .FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await admin.PostAsync("/api/users/1/deactivate", null, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await admin.PostAsJsonAsync("/api/users/1/reset-password", new { newPassword = "Hijack123" }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
    }

    [Fact]
    public async Task Nobody_changes_their_own_role_or_status_or_deletes_themselves()
    {
        var (admin, adminId, _) = await factory.UserClientAsync("Clinic Admin");
        using var _1 = admin;
        var me = await admin.GetAsync($"/api/users/{adminId}", Ct).OkAsync();
        var managerRoleId = await admin.RoleIdAsync("Doctor");

        await admin.PutAsJsonAsync($"/api/users/{adminId}", new { fullName = "Me", allBranches = true, roleId = managerRoleId, rowVersion = me["rowVersion"]!.GetValue<string>() }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);
        await admin.PostAsync($"/api/users/{adminId}/deactivate", null, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);
        await admin.DeleteAsync($"/api/users/{adminId}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);
    }

    [Fact]
    public async Task A_super_admin_may_manage_another_super_admin()
    {
        using var root = await factory.AdminClientAsync();
        var superAdminRoleId = await root.RoleIdAsync("Super Admin");
        var second = await root.PostAsJsonAsync("/api/users", new { username = "sa" + Guid.NewGuid().ToString("N")[..8], fullName = "Second SA", password = "Secret-2468", allBranches = true, roleId = superAdminRoleId, mustChangePassword = false }, Ct)
            .OkAsync(HttpStatusCode.Created);
        var secondId = second["id"]!.GetValue<int>();

        // Two active Super Admins: one may deactivate the other (the "last Super Admin" rule is not in play;
        // it is defence in depth that the API cannot reach — see UserGuardTests in the integration suite).
        await root.PostAsync($"/api/users/{secondId}/deactivate", null, Ct).OkAsync();
        await root.PostAsync($"/api/users/{secondId}/activate", null, Ct).OkAsync();
    }

    [Fact]
    public async Task A_role_that_still_has_users_cannot_be_deleted()
    {
        using var admin = await factory.AdminClientAsync();
        var receptionistRoleId = await admin.RoleIdAsync("Receptionist");
        await admin.PostAsJsonAsync("/api/users", new { username = "inuse" + Guid.NewGuid().ToString("N")[..6], fullName = "In Use", password = "Secret-2468", allBranches = true, roleId = receptionistRoleId }, Ct)
            .OkAsync(HttpStatusCode.Created);

        await admin.DeleteAsync($"/api/roles/{receptionistRoleId}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InUse);
    }

    [Fact]
    public async Task Nobody_grants_permissions_they_do_not_hold()
    {
        // A role manager who is not allowed to change settings…
        using var root = await factory.AdminClientAsync();
        var delegated = await root.PostAsJsonAsync("/api/roles", new
        {
            name = "Role Admin " + Guid.NewGuid().ToString("N")[..6],
            permissionCodes = new[] { "Role.View", "Role.Manage", "User.View" },
        }, Ct).OkAsync(HttpStatusCode.Created);
        var username = "roleadmin" + Guid.NewGuid().ToString("N")[..6];
        await root.PostAsJsonAsync("/api/users", new { username, fullName = "Role Admin", password = "Secret-2468", allBranches = true, roleId = delegated["id"]!.GetValue<int>(), mustChangePassword = false }, Ct)
            .OkAsync(HttpStatusCode.Created);
        using var roleAdmin = factory.NewClient();
        await roleAdmin.LoginAsync(username, "Secret-2468");

        // …cannot mint a role with Settings.Update…
        var body = await roleAdmin.PostAsJsonAsync("/api/roles", new { name = "Sneaky " + Guid.NewGuid().ToString("N")[..6], permissionCodes = new[] { "Settings.Update" } }, Ct)
            .FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        body["errors"]!["meta"]!["permissions"]!.AsArray().Select(p => p!.GetValue<string>()).ShouldBe(["Settings.Update"]);

        // …nor edit a role that holds permissions beyond their own, nor their own role.
        var managerRoleId = await root.RoleIdAsync("Doctor");
        await roleAdmin.PutAsJsonAsync($"/api/roles/{managerRoleId}/permissions", new { permissionCodes = new[] { "Role.View" } }, Ct)
            .FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await roleAdmin.PutAsJsonAsync($"/api/roles/{delegated["id"]!.GetValue<int>()}/permissions", new { permissionCodes = new[] { "Role.View" } }, Ct)
            .FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);

        // Unknown codes are a validation error, not a silent drop.
        await roleAdmin.PostAsJsonAsync("/api/roles", new { name = "Typo", permissionCodes = new[] { "Role.Veiw" } }, Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
    }

    [Fact]
    public async Task Employees_are_numbered_gap_free_and_cannot_be_deleted_while_linked()
    {
        using var admin = await factory.AdminClientAsync();
        var first = await admin.PostAsJsonAsync("/api/employees", new { fullName = "Numbered One" }, Ct).OkAsync(HttpStatusCode.Created);
        var second = await admin.PostAsJsonAsync("/api/employees", new { fullName = "Numbered Two", code = "" }, Ct).OkAsync(HttpStatusCode.Created);

        var a = int.Parse(first["code"]!.GetValue<string>()["EMP-".Length..], System.Globalization.CultureInfo.InvariantCulture);
        var b = int.Parse(second["code"]!.GetValue<string>()["EMP-".Length..], System.Globalization.CultureInfo.InvariantCulture);
        b.ShouldBe(a + 1);
        first["code"]!.GetValue<string>().ShouldMatch("^EMP-\\d{4}$");

        await admin.PostAsJsonAsync("/api/employees", new { fullName = "Clash", code = first["code"]!.GetValue<string>() }, Ct)
            .FailAsync(HttpStatusCode.Conflict, ErrorCodes.Duplicate);

        var roleId = await admin.RoleIdAsync("Receptionist");
        var employeeId = first["id"]!.GetValue<int>();
        await admin.PostAsJsonAsync("/api/users", new { username = "linked" + Guid.NewGuid().ToString("N")[..6], fullName = "Linked", password = "Secret-2468", allBranches = true, roleId, employeeId }, Ct)
            .OkAsync(HttpStatusCode.Created);
        await admin.PostAsJsonAsync("/api/users", new { username = "linked2" + Guid.NewGuid().ToString("N")[..6], fullName = "Linked Twice", password = "Secret-2468", allBranches = true, roleId, employeeId }, Ct)
            .FailAsync(HttpStatusCode.Conflict, ErrorCodes.Duplicate);
        await admin.DeleteAsync($"/api/employees/{employeeId}", Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.InUse);
    }
}
