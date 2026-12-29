using MediCore.Domain.Common;
using MediCore.Domain.Settings;

namespace MediCore.Domain.Tests;

public sealed class DocumentSequenceTests
{
    [Theory]
    [InlineData("CON-", 6, 42, 2026, "CON-000042")]
    [InlineData("EMP-", 4, 7, 2026, "EMP-0007")]
    [InlineData("CON-{YYYY}-", 5, 1, 2026, "CON-2026-00001")]
    [InlineData("", 0, 123, 2026, "123")]
    [InlineData("RX-", 3, 12345, 2026, "RX-12345")]
    public void Format_applies_prefix_year_token_and_minimum_padding(string prefix, byte padding, long number, int year, string expected) =>
        DocumentSequence.Format(prefix, padding, number, year).ShouldBe(expected);

    [Fact]
    public void Padding_above_the_maximum_is_refused()
    {
        var sequence = new DocumentSequence(SequenceKind.Patient, "CON-", 6);

        Should.Throw<BusinessRuleException>(() => sequence.UpdateFormat("CON-", DocumentSequence.MaxPadding + 1));
    }

    [Fact]
    public void Sequence_kind_values_are_stable()
    {
        // Stored as tinyint: renumbering would corrupt existing rows.
        ((byte)SequenceKind.Patient).ShouldBe((byte)1);
        ((byte)SequenceKind.LabOrder).ShouldBe((byte)5);
        ((byte)SequenceKind.Employee).ShouldBe((byte)14);
    }
}

public sealed class SettingsGroupTests
{
    [Fact]
    public void Defaults_are_the_careful_ones()
    {
        new RegionalSettings().CurrencyDecimals.ShouldBe(2);
        new SecuritySettings().RequireMfaForPrivileged.ShouldBeTrue();
        new SecuritySettings().MaxFailedLoginAttempts.ShouldBe(5);
        new SecuritySettings().LockoutMinutes.ShouldBe(15);
    }

    [Fact]
    public void Every_group_has_a_distinct_storage_key()
    {
        string[] keys =
        [
            BusinessSettings.Key, RegionalSettings.Key, SecuritySettings.Key,
        ];
        keys.Distinct().Count().ShouldBe(keys.Length);
    }
}
