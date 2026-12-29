using MediCore.Application.Common.Security;

namespace MediCore.Application.Tests;

public sealed class PermissionCatalogTests
{
    [Fact]
    public void The_catalog_has_the_documented_permissions() =>
        Permissions.All.Count.ShouldBe(51);

    [Fact]
    public void Codes_are_unique_and_follow_Module_dot_Action()
    {
        Permissions.All.Select(p => p.Code).Distinct(StringComparer.Ordinal).Count().ShouldBe(Permissions.All.Count);
        Permissions.All.ShouldAllBe(p => System.Text.RegularExpressions.Regex.IsMatch(p.Code, "^[A-Z][A-Za-z]+\\.[A-Z][A-Za-z]+$"));
        Permissions.All.ShouldAllBe(p => !string.IsNullOrWhiteSpace(p.Module) && !string.IsNullOrWhiteSpace(p.Description));
    }

    [Fact]
    public void Every_constant_is_in_the_catalog()
    {
        var constants = typeof(Permissions).GetNestedTypes()
            .Where(t => t.Name != nameof(Permissions.Modules))
            .SelectMany(t => t.GetFields())
            .Where(f => f.IsLiteral)
            .Select(f => (string)f.GetRawConstantValue()!)
            .ToList();

        constants.Count.ShouldBe(51);
        constants.ShouldAllBe(code => Permissions.IsDefined(code));
    }

    [Fact]
    public void Every_default_role_grants_only_catalog_permissions()
    {
        foreach (var role in DefaultRoles.All)
        {
            role.Permissions.ShouldAllBe(code => Permissions.IsDefined(code), $"role {role.Name}");
            role.Permissions.Distinct(StringComparer.Ordinal).Count().ShouldBe(role.Permissions.Count, $"role {role.Name} has duplicates");
        }
    }

    [Fact]
    public void Super_Admin_is_the_only_system_role_and_holds_permissions_implicitly()
    {
        var system = DefaultRoles.All.Where(r => r.IsSystem).ToList();
        system.Count.ShouldBe(1);
        system[0].Name.ShouldBe(DefaultRoles.SuperAdmin);
        system[0].Permissions.ShouldBeEmpty();
    }

    /// <summary>The design, row by row: a change to a default role is a change here too. CA = Clinic Admin, DR = Doctor, NU = Nurse, RE = Receptionist, LT = Lab Technician.</summary>
    [Theory]
    [InlineData("Dashboard.View", "CA DR NU RE LT")]
    [InlineData("Patient.View", "CA DR NU RE LT")]
    [InlineData("Patient.Create", "CA DR NU RE")]
    [InlineData("Patient.Update", "CA DR NU RE")]
    [InlineData("Patient.Delete", "CA")]
    [InlineData("Patient.Consent", "CA DR NU RE")]
    [InlineData("Patient.Portal", "CA RE")]
    [InlineData("Patient.Emergency", "DR NU")]
    [InlineData("Appointment.View", "CA DR NU RE")]
    [InlineData("Appointment.Manage", "CA DR NU RE")]
    [InlineData("Clinical.View", "CA DR NU")]
    [InlineData("Clinical.Update", "DR NU")]
    [InlineData("Clinical.Vitals", "DR NU")]
    [InlineData("Clinical.FollowUp", "DR NU")]
    [InlineData("Encounter.Write", "DR")]
    [InlineData("Encounter.Sign", "DR")]
    [InlineData("Encounter.Release", "DR")]
    [InlineData("Prescription.View", "CA DR NU")]
    [InlineData("Prescription.Write", "DR")]
    [InlineData("Prescription.Sign", "DR")]
    [InlineData("Prescription.Dispense", "NU")]
    [InlineData("Lab.View", "CA DR NU LT")]
    [InlineData("Lab.Request", "DR")]
    [InlineData("Lab.Process", "LT")]
    [InlineData("Lab.Verify", "DR LT")]
    [InlineData("Lab.Release", "DR")]
    [InlineData("Document.View", "CA DR NU")]
    [InlineData("Document.Upload", "CA DR NU")]
    [InlineData("Document.Restricted", "DR")]
    [InlineData("Document.Release", "DR")]
    [InlineData("Document.Delete", "")]
    [InlineData("Doctor.Manage", "CA")]
    [InlineData("Catalog.Manage", "CA")]
    [InlineData("Catalog.Templates", "CA DR")]
    [InlineData("Catalog.LetterPads", "CA DR")]
    [InlineData("Report.Patients", "CA DR")]
    [InlineData("Report.Clinical", "CA DR")]
    [InlineData("Report.Laboratory", "CA DR LT")]
    [InlineData("Report.Export", "CA")]
    [InlineData("Report.Build", "CA")]
    [InlineData("Employee.View", "CA")]
    [InlineData("Employee.Manage", "CA")]
    [InlineData("User.View", "CA")]
    [InlineData("User.Create", "CA")]
    [InlineData("User.Update", "CA")]
    [InlineData("User.Delete", "CA")]
    [InlineData("Role.View", "CA")]
    [InlineData("Role.Manage", "CA")]
    [InlineData("Settings.View", "CA")]
    [InlineData("Settings.Update", "CA")]
    [InlineData("AuditLog.View", "CA")]
    public void The_default_role_matrix_matches_the_design(string permission, string holders)
    {
        var abbreviations = new Dictionary<string, string>
        {
            ["CA"] = DefaultRoles.ClinicAdmin,
            ["DR"] = DefaultRoles.Doctor,
            ["NU"] = DefaultRoles.Nurse,
            ["RE"] = DefaultRoles.Receptionist,
            ["LT"] = DefaultRoles.LabTechnician,
        };
        var expected = holders.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(a => abbreviations[a]).Order().ToList();
        var actual = DefaultRoles.All.Where(r => !r.IsSystem && r.Permissions.Contains(permission)).Select(r => r.Name).Order().ToList();

        actual.ShouldBe(expected, $"holders of {permission}");
    }

    [Fact]
    public void The_matrix_covers_every_permission()
    {
        var covered = typeof(PermissionCatalogTests).GetMethod(nameof(The_default_role_matrix_matches_the_design))!
            .GetCustomAttributes(typeof(InlineDataAttribute), false)
            .Cast<InlineDataAttribute>()
            .Select(a => (string)a.Data[0]!)
            .ToHashSet();

        Permissions.All.Select(p => p.Code).Where(c => !covered.Contains(c)).ShouldBeEmpty();
    }
}
