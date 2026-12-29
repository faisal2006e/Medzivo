using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;

namespace MediCore.Application.Tests;

public sealed class PasswordPolicyTests
{
    private static readonly SecuritySettings Defaults = new();

    [Theory]
    [InlineData("Secret-2468")]
    [InlineData("k7m2x9q4")]
    public void A_password_meeting_the_policy_passes(string password) =>
        Should.NotThrow(() => PasswordPolicy.EnsureValid("password", password, Defaults, "cashier7"));

    [Theory]
    [InlineData("Password123")]
    [InlineData("A1B2C3D4")]
    [InlineData(" qwerty123 ")]
    public void A_password_from_the_top_of_the_breach_lists_is_refused_whatever_its_case(string password) =>
        Should.Throw<ValidationFailedException>(() => PasswordPolicy.EnsureValid("password", password, Defaults))
            .Fields!["password"].ShouldContain(m => m.Contains("common", StringComparison.Ordinal));

    [Fact]
    public void A_password_holding_the_username_is_refused_but_a_short_username_is_not_looked_for()
    {
        Should.Throw<ValidationFailedException>(() => PasswordPolicy.EnsureValid("newPassword", "MyAisha-2468", Defaults, "aisha"))
            .Fields!["newPassword"].ShouldContain(m => m.Contains("username", StringComparison.Ordinal));
        Should.NotThrow(() => PasswordPolicy.EnsureValid("newPassword", "Ab-2468-xyz", Defaults, "ab"));
    }

    [Theory]
    [InlineData("Ab1", "at least 8")]
    [InlineData("abcdefgh", "digit")]
    [InlineData("12345678", "letter")]
    public void A_weak_password_is_a_field_error_with_the_policy_code(string password, string expected)
    {
        var ex = Should.Throw<ValidationFailedException>(() => PasswordPolicy.EnsureValid("newPassword", password, Defaults));

        ex.Code.ShouldBe(ErrorCodes.PasswordPolicy);
        ex.Fields!["newPassword"].ShouldContain(m => m.Contains(expected, StringComparison.Ordinal));
        ex.Meta!["minLength"].ShouldBe(8);
    }

    [Fact]
    public void The_policy_follows_the_security_settings() =>
        Should.NotThrow(() => PasswordPolicy.EnsureValid("password", "abcdef", new SecuritySettings { PasswordMinLength = 6, PasswordRequiresDigit = false }));
}

public sealed class RowVersionTests
{
    [Fact]
    public void Round_trips_base64() =>
        RowVersions.Decode(RowVersions.Encode([0, 0, 0, 0, 0, 0, 7, 209])).ShouldBe(new byte[] { 0, 0, 0, 0, 0, 0, 7, 209 });

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not base64!")]
    public void Missing_or_garbled_versions_are_field_errors(string? value) =>
        Should.Throw<ValidationFailedException>(() => RowVersions.Decode(value)).Fields!.ShouldContainKey("rowVersion");
}

public sealed class LookupRequestTests
{
    [Fact]
    public void Ids_are_parsed_deduplicated_and_garbage_is_ignored() =>
        new LookupRequest { Ids = "12, 40,abc,,12" }.ParseIds().ShouldBe([12, 40]);

    [Fact]
    public void A_blank_search_is_no_term()
    {
        new LookupRequest { Search = "   " }.Term.ShouldBeNull();
        new LookupRequest { Search = " ali " }.Term.ShouldBe("ali");
    }
}
