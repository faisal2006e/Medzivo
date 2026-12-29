using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Clinics;
using MediCore.Domain.Platform;

namespace MediCore.Domain.Tests;

public sealed class UserTests
{
    private static User NewUser() => new("  ayesha ", " Ayesha Khan ", " ayesha@example.com ", "hash", roleId: 4, employeeId: null, mustChangePassword: true);

    [Fact]
    public void Constructor_trims_input_and_starts_active_with_a_stamp()
    {
        var user = NewUser();

        user.Username.ShouldBe("ayesha");
        user.FullName.ShouldBe("Ayesha Khan");
        user.Email.ShouldBe("ayesha@example.com");
        user.IsActive.ShouldBeTrue();
        user.MustChangePassword.ShouldBeTrue();
        user.SecurityStamp.ShouldNotBeNullOrWhiteSpace();
    }

    [Fact]
    public void Blank_email_is_stored_as_null()
    {
        var user = new User("a", "A", "   ", "hash", 1, null, false);
        user.Email.ShouldBeNull();
    }

    [Fact]
    public void SetPassword_rotates_the_stamp_and_sets_the_change_flag()
    {
        var user = NewUser();
        var stamp = user.SecurityStamp;

        user.SetPassword("new-hash", mustChangePassword: false);

        user.PasswordHash.ShouldBe("new-hash");
        user.MustChangePassword.ShouldBeFalse();
        user.SecurityStamp.ShouldNotBe(stamp);
        user.FailedLoginCount.ShouldBe(0);
        user.LockoutEndAt.ShouldBeNull();
    }

    [Fact]
    public void ChangeRole_to_a_different_role_rotates_the_stamp()
    {
        var user = NewUser();
        var stamp = user.SecurityStamp;

        user.ChangeRole(7);

        user.RoleId.ShouldBe(7);
        user.SecurityStamp.ShouldNotBe(stamp);
    }

    [Fact]
    public void ChangeRole_to_the_same_role_changes_nothing()
    {
        var user = NewUser();
        var stamp = user.SecurityStamp;

        user.ChangeRole(4);

        user.SecurityStamp.ShouldBe(stamp);
    }

    [Fact]
    public void Deactivate_rotates_the_stamp_and_activate_restores()
    {
        var user = NewUser();
        var stamp = user.SecurityStamp;

        user.Deactivate();
        user.IsActive.ShouldBeFalse();
        user.SecurityStamp.ShouldNotBe(stamp);

        user.Activate();
        user.IsActive.ShouldBeTrue();
    }

    [Fact]
    public void Upgrading_the_hash_is_not_a_password_change()
    {
        var user = NewUser();
        var stamp = user.SecurityStamp;

        user.UpgradePasswordHash("stronger-hash");

        user.PasswordHash.ShouldBe("stronger-hash");
        user.SecurityStamp.ShouldBe(stamp);
    }

    [Fact]
    public void A_user_without_a_lockout_is_not_locked_out() =>
        NewUser().IsLockedOut(DateTime.UtcNow).ShouldBeFalse();
}

public sealed class RoleTests
{
    [Fact]
    public void SetPermissions_reports_whether_anything_changed()
    {
        var role = new Role("Receptionist", null);

        role.SetPermissions([1, 2, 3]).ShouldBeTrue();
        role.SetPermissions([3, 2, 1]).ShouldBeFalse();
        role.SetPermissions([1, 2]).ShouldBeTrue();

        role.Permissions.Select(p => p.PermissionId).Order().ShouldBe([1, 2]);
    }

    [Fact]
    public void A_system_role_cannot_be_edited()
    {
        var role = new Role(Role.SuperAdminName, null, isSystem: true);

        var ex = Should.Throw<BusinessRuleException>(() => role.Update("Renamed", null));
        ex.Code.ShouldBe(ErrorCodes.SystemRecord);
        Should.Throw<BusinessRuleException>(() => role.SetPermissions([1]));
    }

    [Fact]
    public void Only_the_system_role_named_Super_Admin_is_super_admin()
    {
        new Role(Role.SuperAdminName, null, isSystem: true).IsSuperAdmin.ShouldBeTrue();
        new Role(Role.SuperAdminName, null, isSystem: false).IsSuperAdmin.ShouldBeFalse();
        new Role("Admin", null, isSystem: true).IsSuperAdmin.ShouldBeFalse();
    }
}

public sealed class RefreshTokenTests
{
    private static readonly DateTime Now = new(2026, 9, 13, 10, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void A_fresh_token_is_usable_until_it_expires()
    {
        var token = new RefreshToken(1, new string('a', 64), Guid.NewGuid(), Now, Now.AddDays(7), "127.0.0.1", "agent");

        token.IsUsable(Now).ShouldBeTrue();
        token.IsUsable(Now.AddDays(7)).ShouldBeFalse();
    }

    [Fact]
    public void Consumed_or_revoked_tokens_are_not_usable()
    {
        var consumed = new RefreshToken(1, "h1", Guid.NewGuid(), Now, Now.AddDays(7), null, null);
        consumed.Consume(Now);
        consumed.IsUsable(Now).ShouldBeFalse();

        var revoked = new RefreshToken(1, "h2", Guid.NewGuid(), Now, Now.AddDays(7), null, null);
        revoked.Revoke(Now, RefreshTokenRevocationReasons.Logout);
        revoked.IsUsable(Now).ShouldBeFalse();
        revoked.RevokedReason.ShouldBe(RefreshTokenRevocationReasons.Logout);
    }

    [Fact]
    public void Revoking_twice_keeps_the_first_reason()
    {
        var token = new RefreshToken(1, "h", Guid.NewGuid(), Now, Now.AddDays(7), null, null);
        token.Revoke(Now, RefreshTokenRevocationReasons.Reuse);
        token.Revoke(Now.AddMinutes(1), RefreshTokenRevocationReasons.Logout);

        token.RevokedReason.ShouldBe(RefreshTokenRevocationReasons.Reuse);
        token.RevokedAt.ShouldBe(Now);
    }

    [Fact]
    public void Oversized_client_details_are_truncated()
    {
        var token = new RefreshToken(1, "h", Guid.NewGuid(), Now, Now.AddDays(7), new string('1', 100), new string('x', 2000));

        token.CreatedByIp!.Length.ShouldBe(RefreshToken.IpMaxLength);
        token.UserAgent!.Length.ShouldBe(RefreshToken.UserAgentMaxLength);
    }
}

public sealed class BranchTests
{
    [Fact]
    public void The_default_branch_cannot_be_deactivated()
    {
        var main = new Branch("MAIN", "Main branch", BranchType.Clinic, isDefault: true);

        Should.Throw<BusinessRuleException>(main.Deactivate);
        main.IsActive.ShouldBeTrue();
    }

    [Fact]
    public void Other_branchs_can_be_deactivated()
    {
        var laboratory = new Branch("LAB", "Laboratory", BranchType.Laboratory);
        laboratory.Deactivate();
        laboratory.IsActive.ShouldBeFalse();
    }
}

public sealed class SupportAccountTests
{
    private static readonly DateTime Now = new(2026, 9, 16, 10, 0, 0, DateTimeKind.Utc);

    private static SupportSession NewVisit() => new(4, 7, " ops@medicore.test ", " Ops Person ", "  Receipts print twice on till 2  ", new string('a', 64), Now);

    [Fact]
    public void The_support_account_is_a_super_admin_with_no_password_to_change()
    {
        var support = User.NewSupport(User.SupportUsername, "!no-password", superAdminRoleId: 1);

        support.IsSupport.ShouldBeTrue();
        support.FullName.ShouldBe("Medzivo Support");
        support.MustChangePassword.ShouldBeFalse();
        support.RoleId.ShouldBe(1);
    }

    [Fact]
    public void Keeping_the_account_puts_it_back_as_MediCore_keeps_it()
    {
        var support = User.NewSupport(User.SupportUsername, "!no-password", superAdminRoleId: 1);
        support.Deactivate();
        support.ChangeRole(5);
        support.UpdateProfile("Someone else", "someone@example.com", employeeId: 3);

        support.KeepAsSupport(superAdminRoleId: 1);

        support.IsActive.ShouldBeTrue();
        support.RoleId.ShouldBe(1);
        support.FullName.ShouldBe("Medzivo Support");
        support.Email.ShouldBeNull();
        support.EmployeeId.ShouldBeNull();
        Should.Throw<InvalidOperationException>(() => new User("ayesha", "Ayesha", null, "hash", 4, null, false).KeepAsSupport(1));
    }

    [Fact]
    public void A_visit_waits_for_its_link_for_two_minutes_and_lasts_an_hour()
    {
        var visit = NewVisit();

        visit.ClinicId.ShouldBe(4);
        visit.Reason.ShouldBe("Receipts print twice on till 2");
        visit.StaffEmail.ShouldBe("ops@medicore.test");
        visit.StaffName.ShouldBe("Ops Person");
        visit.CodeExpiresAt.ShouldBe(Now.AddMinutes(2));
        visit.EndsAt.ShouldBe(Now.AddHours(1));
        visit.StatusAt(Now.AddMinutes(1)).ShouldBe(SupportSessionStatus.Waiting);
        visit.StatusAt(Now.AddMinutes(2)).ShouldBe(SupportSessionStatus.Expired);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Too short")]
    public void A_visit_needs_a_reason_the_clinic_can_read(string reason)
    {
        var refused = Should.Throw<ValidationFailedException>(() => new SupportSession(4, 7, "ops@medicore.test", "Ops", reason, new string('a', 64), Now));
        refused.Fields!.ShouldContainKey("reason");
        Should.Throw<ValidationFailedException>(() => new SupportSession(4, 7, "ops@medicore.test", "Ops", new string('x', 501), new string('a', 64), Now));
    }

    [Fact]
    public void A_waiting_visit_can_be_ended_and_one_that_is_over_cannot()
    {
        var visit = NewVisit();
        visit.End(Now.AddMinutes(1), "admin");

        visit.StatusAt(Now.AddMinutes(1)).ShouldBe(SupportSessionStatus.Ended);
        visit.EndedBy.ShouldBe("admin");
        Should.Throw<BusinessRuleException>(() => visit.End(Now.AddMinutes(2), "admin")).Code.ShouldBe(ErrorCodes.InvalidState);
        Should.Throw<BusinessRuleException>(() => NewVisit().End(Now.AddMinutes(3), "admin")).Code.ShouldBe(ErrorCodes.InvalidState);
    }

    [Fact]
    public void A_visit_nobody_ended_is_over_when_its_hour_is_up()
    {
        var visit = NewVisit();

        visit.EndByTime(Now.AddHours(2));

        visit.EndedAt.ShouldBe(visit.EndsAt, "it ended when its hour was up, not when the sweep noticed");
        visit.EndedBy.ShouldBe("time");
        visit.StatusAt(Now.AddHours(2)).ShouldBe(SupportSessionStatus.Ended);
    }
}
