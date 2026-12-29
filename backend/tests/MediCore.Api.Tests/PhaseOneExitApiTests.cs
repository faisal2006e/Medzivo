using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using MediCore.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MediCore.Api.Tests;

/// <summary>
/// docs/08-phases.md, Phase 1 exit: an Admin creates a Receptionist user and a custom role; the
/// Receptionist logs in and sees only what the role permits (UI and API); every change appears in
/// AuditLogs; the users grid filters/sorts/exports with column settings persisted per user.
/// </summary>
public sealed class PhaseOneExitApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<List<(string Action, string? Entity, string? RecordId)>> AuditAsync()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var rows = await db.AuditLogs.AsNoTracking().OrderBy(a => a.Id).Select(a => new { a.Action, a.EntityName, a.RecordId }).ToListAsync(Ct);
        return rows.Select(r => (r.Action, r.EntityName, r.RecordId)).ToList();
    }

    [Fact]
    public async Task An_admin_creates_a_receptionist_and_a_custom_role_and_the_receptionist_sees_only_what_it_permits()
    {
        var (admin, _, _) = await factory.UserClientAsync("Clinic Admin", "admin");
        using var _1 = admin;

        // A custom role: receptionist plus viewing employees.
        var role = await admin.PostAsJsonAsync("/api/roles", new
        {
            name = "Senior Receptionist " + Guid.NewGuid().ToString("N")[..6],
            description = "Receptionist who can look up staff",
            permissionCodes = new[] { "Appointment.Manage", "Appointment.View", "Patient.View", "Employee.View" },
        }, Ct).OkAsync(HttpStatusCode.Created);
        var roleId = role["id"]!.GetValue<int>();
        role["permissionCodes"]!.AsArray().Count.ShouldBe(4);

        // A receptionist user in that role.
        var username = "receptionist" + Guid.NewGuid().ToString("N")[..8];
        var user = await admin.PostAsJsonAsync("/api/users", new { username, fullName = "Ayesha Khan", password = "Secret-2468", allBranches = true, roleId, mustChangePassword = false }, Ct)
            .OkAsync(HttpStatusCode.Created);
        var userId = user["id"]!.GetValue<int>();

        // The receptionist signs in and sees exactly the role's permissions.
        using var receptionist = factory.NewClient();
        var session = await receptionist.LoginAsync(username, "Secret-2468");
        session["user"]!["permissions"]!.AsArray().Select(p => p!.GetValue<string>()).Order()
            .ShouldBe(["Appointment.Manage", "Appointment.View", "Employee.View", "Patient.View"]);

        await receptionist.GetAsync("/api/employees", Ct).OkAsync();
        await receptionist.GetAsync("/api/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await receptionist.GetAsync("/api/roles", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await receptionist.PostAsJsonAsync("/api/employees", new { fullName = "Nope" }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);

        // Tightening the role takes effect on the receptionist's very next request (permissions are not in the token).
        await admin.PutAsJsonAsync($"/api/roles/{roleId}/permissions", new { permissionCodes = new[] { "Appointment.Manage", "Appointment.View", "Patient.View" } }, Ct).OkAsync();
        await receptionist.GetAsync("/api/employees", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);

        // Every change is in the audit log.
        var audit = await AuditAsync();
        var roleKey = roleId.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var userKey = userId.ToString(System.Globalization.CultureInfo.InvariantCulture);
        audit.ShouldContain(a => a.Action == "Created" && a.Entity == "Role" && a.RecordId == roleKey);
        audit.Count(a => a.Action == "PermissionChanged" && a.Entity == "Role" && a.RecordId == roleKey).ShouldBe(2);
        audit.ShouldContain(a => a.Action == "Created" && a.Entity == "User" && a.RecordId == userKey);
        audit.ShouldContain(a => a.Action == "Login" && a.Entity == "User" && a.RecordId == userKey);
    }

    [Fact]
    public async Task The_users_grid_filters_sorts_exports_and_keeps_column_settings_per_user()
    {
        using var admin = await factory.AdminClientAsync();
        var roleId = await admin.RoleIdAsync("Receptionist");
        var tag = "grid" + Guid.NewGuid().ToString("N")[..6];
        foreach (var name in new[] { "Zara", "Adeel", "Maryam" })
        {
            await admin.PostAsJsonAsync("/api/users", new { username = $"{tag}.{name.ToLowerInvariant()}", fullName = $"{name} {tag}", password = "Secret-2468", allBranches = true, roleId }, Ct)
                .OkAsync(HttpStatusCode.Created);
        }

        var filters = Uri.EscapeDataString($$"""[{"col":"username","type":"startsWith","value":"{{tag}}"}]""");
        var page = await admin.GetAsync($"/api/users?startRow=0&endRow=50&sortColumn=fullName&sortDirection=desc&filters={filters}&columns=username,fullName", Ct).OkAsync();

        page["recordsFiltered"]!.GetValue<int>().ShouldBe(3);
        page["data"]!.AsArray().Select(r => r!["fullName"]!.GetValue<string>()).ShouldBe([$"Zara {tag}", $"Maryam {tag}", $"Adeel {tag}"]);
        page["data"]!.AsArray()[0]!.AsObject().Select(p => p.Key).Order().ShouldBe(["fullName", "id", "isActive", "isSupport", "username"]);

        // Export: the raised cap needs Report.Export (Admin/Super Admin have it; a Receptionist does not).
        var export = await admin.GetAsync($"/api/users?startRow=0&endRow=50000&export=true&filters={filters}", Ct).OkAsync();
        export["data"]!.AsArray().Count.ShouldBe(3);
        await admin.GetAsync("/api/users?startRow=0&endRow=50000", Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.GridPageTooLarge);

        // Column settings persist per user: order, width, pinning and visibility.
        var saved = await admin.PutAsJsonAsync("/api/grid-column-access/me", new
        {
            gridId = "users",
            columns = new object[]
            {
                new { field = "fullName", allowedToView = true, width = 240, sortOrder = 0, isPinned = true },
                new { field = "email", allowedToView = false, sortOrder = 1 },
                new { field = "username", allowedToView = true, sortOrder = 2 },
            },
        }, Ct).OkAsync();
        saved["saved"]!.GetValue<int>().ShouldBe(3);

        var mine = await admin.GetAsync("/api/grid-column-access/me/users", Ct).OkAsync();
        var fullName = Column(mine, "fullName");
        fullName["width"]!.GetValue<int>().ShouldBe(240);
        fullName["isPinned"]!.GetValue<bool>().ShouldBeTrue();
        fullName["sortOrder"]!.GetValue<int>().ShouldBe(0);
        Column(mine, "email")["allowedToView"]!.GetValue<bool>().ShouldBeFalse();
        mine["defaultSort"]!["column"]!.GetValue<string>().ShouldBe("fullName");
        mine["maxExportRows"]!.GetValue<int>().ShouldBe(50000);

        // Another user's settings are untouched by mine.
        var (other, _, _) = await factory.UserClientAsync("Clinic Admin", "other");
        using var _2 = other;
        var theirs = await other.GetAsync("/api/grid-column-access/me/users", Ct).OkAsync();
        Column(theirs, "fullName")["width"].ShouldBeNull();

        // The version changes after a save and resets.
        var before = (await admin.GetAsync("/api/grid-column-access/me/users/version", Ct).OkAsync())["version"]!.GetValue<string>();
        await admin.DeleteAsync("/api/grid-column-access/me/users", Ct).OkAsync();
        var after = (await admin.GetAsync("/api/grid-column-access/me/users/version", Ct).OkAsync())["version"]!.GetValue<string>();
        after.ShouldNotBe(before);
        Column(await admin.GetAsync("/api/grid-column-access/me/users", Ct).OkAsync(), "fullName")["width"].ShouldBeNull();
    }

    [Fact]
    public async Task Permission_gated_columns_and_grids_stay_on_the_server()
    {
        var (receptionist, _, _) = await factory.UserClientAsync("Receptionist");
        using var _1 = receptionist;

        await receptionist.GetAsync("/api/grid-column-access/me/users", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        await receptionist.GetAsync("/api/users?export=true&endRow=100", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);

        var unknown = Uri.EscapeDataString("""[{"col":"passwordHash","type":"contains","value":"a"}]""");
        using var admin = await factory.AdminClientAsync();
        await admin.GetAsync($"/api/users?filters={unknown}", Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.GridColumnNotAllowed);
    }

    private static JsonNode Column(JsonNode access, string field) =>
        access["columns"]!.AsArray().Single(c => c!["field"]!.GetValue<string>() == field)!;
}
