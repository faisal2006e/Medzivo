using MediCore.Domain.Common;
using MediCore.Domain.Platform;

namespace MediCore.Domain.Tests;

/// <summary>The clinic's status follows its dates (docs/20 §7).</summary>
public sealed class ClinicStatusTests
{
    private const int Grace = 7;
    private static readonly DateTime Now = new(2026, 9, 15, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Created = new(2026, 9, 15);

    /// <summary>A 14-day trial from 15 Sep: its last day is 28 Sep.</summary>
    private static Clinic NewClinic(int trialDays = 14) =>
        new("greenfield", "Greenfield Stores", "MediCore_Clinic_greenfield", 1, Created.AddDays(trialDays - 1), null, null, null, null, Now, null);

    [Fact]
    public void A_new_clinic_is_on_trial_until_the_last_day_of_it()
    {
        var clinic = NewClinic();
        clinic.Status.ShouldBe(ClinicStatus.Trial);
        clinic.TrialEndsAt.ShouldBe(new DateOnly(2026, 9, 28));

        clinic.Evaluate(new DateOnly(2026, 9, 28), Grace, Now).ShouldBeFalse();
        clinic.Status.ShouldBe(ClinicStatus.Trial);
    }

    [Fact]
    public void An_unpaid_trial_is_past_due_the_day_after_and_read_only_when_the_grace_is_over()
    {
        var clinic = NewClinic();
        clinic.Evaluate(new DateOnly(2026, 9, 29), Grace, Now).ShouldBeTrue();
        clinic.Status.ShouldBe(ClinicStatus.PastDue);
        clinic.PastDueSince.ShouldBe(new DateOnly(2026, 9, 29));
        clinic.ReadOnlyFrom(Grace).ShouldBe(new DateOnly(2026, 10, 6));

        clinic.Evaluate(new DateOnly(2026, 10, 5), Grace, Now).ShouldBeFalse();
        clinic.Status.ShouldBe(ClinicStatus.PastDue);

        clinic.Evaluate(new DateOnly(2026, 10, 6), Grace, Now).ShouldBeTrue();
        clinic.Status.ShouldBe(ClinicStatus.ReadOnly);
        clinic.ReadOnlyFrom(Grace).ShouldBeNull();
    }

    [Fact]
    public void A_clinic_with_no_trial_is_past_due_at_once()
    {
        var clinic = NewClinic(trialDays: 0);
        clinic.Evaluate(Created, Grace, Now).ShouldBeTrue();
        clinic.Status.ShouldBe(ClinicStatus.PastDue);
        clinic.PastDueSince.ShouldBe(Created);
    }

    [Fact]
    public void Paying_during_the_trial_starts_the_paid_months_after_it()
    {
        var clinic = NewClinic();
        clinic.ApplyPayment(new DateOnly(2026, 9, 20), months: 1, new DateOnly(2026, 9, 20), Grace, Now);

        clinic.PaidUntil.ShouldBe(new DateOnly(2026, 10, 28));
        clinic.Status.ShouldBe(ClinicStatus.Active);
    }

    [Fact]
    public void A_late_payment_pays_for_the_days_used_while_past_due()
    {
        var clinic = NewClinic();
        clinic.Evaluate(new DateOnly(2026, 10, 3), Grace, Now);
        clinic.Status.ShouldBe(ClinicStatus.PastDue);

        clinic.ApplyPayment(new DateOnly(2026, 10, 3), months: 1, new DateOnly(2026, 10, 3), Grace, Now);
        clinic.PaidUntil.ShouldBe(new DateOnly(2026, 10, 28));
        clinic.Status.ShouldBe(ClinicStatus.Active);
        clinic.PastDueSince.ShouldBeNull();
    }

    [Fact]
    public void A_payment_that_does_not_reach_today_leaves_the_clinic_where_its_dates_say()
    {
        var clinic = NewClinic();
        clinic.Evaluate(new DateOnly(2027, 1, 10), Grace, Now);
        clinic.Status.ShouldBe(ClinicStatus.ReadOnly);

        // One month from the trial's end reaches 28 Oct: still unpaid since 29 Oct, and past the grace.
        clinic.ApplyPayment(new DateOnly(2027, 1, 10), months: 1, new DateOnly(2027, 1, 10), Grace, Now);
        clinic.PaidUntil.ShouldBe(new DateOnly(2026, 10, 28));
        clinic.Status.ShouldBe(ClinicStatus.ReadOnly);
        clinic.PastDueSince.ShouldBe(new DateOnly(2026, 10, 29));
    }

    [Fact]
    public void Paid_months_run_on_from_the_last_paid_day()
    {
        var clinic = NewClinic();
        clinic.ApplyPayment(new DateOnly(2026, 9, 20), 1, new DateOnly(2026, 9, 20), Grace, Now);
        clinic.ApplyPayment(new DateOnly(2026, 10, 25), 3, new DateOnly(2026, 10, 25), Grace, Now);

        clinic.PaidUntil.ShouldBe(new DateOnly(2027, 1, 28));
        clinic.Status.ShouldBe(ClinicStatus.Active);

        clinic.Evaluate(new DateOnly(2027, 1, 29), Grace, Now).ShouldBeTrue();
        clinic.Status.ShouldBe(ClinicStatus.PastDue);
        clinic.PastDueSince.ShouldBe(new DateOnly(2027, 1, 29));
    }

    [Fact]
    public void Voiding_a_payment_recalculates_paid_until_from_the_ones_still_standing()
    {
        var clinic = NewClinic();
        var today = new DateOnly(2026, 10, 30);
        clinic.ApplyPayment(new DateOnly(2026, 9, 20), 1, today, Grace, Now);
        clinic.ApplyPayment(new DateOnly(2026, 10, 25), 1, today, Grace, Now);
        clinic.PaidUntil.ShouldBe(new DateOnly(2026, 11, 28));

        clinic.RecalculatePaidUntil([(new DateOnly(2026, 9, 20), 1)], today, Grace, Now);
        clinic.PaidUntil.ShouldBe(new DateOnly(2026, 10, 28));
        clinic.Status.ShouldBe(ClinicStatus.PastDue);

        clinic.RecalculatePaidUntil([], today, Grace, Now);
        clinic.PaidUntil.ShouldBeNull();
        clinic.Status.ShouldBe(ClinicStatus.ReadOnly);
    }

    [Fact]
    public void Suspended_and_cancelled_clinics_only_move_by_hand_and_resume_where_their_dates_say()
    {
        var clinic = NewClinic();
        clinic.Suspend("Asked to pause", Now);
        clinic.Status.ShouldBe(ClinicStatus.Suspended);
        clinic.IsOpen.ShouldBeFalse();
        clinic.Evaluate(new DateOnly(2026, 12, 1), Grace, Now).ShouldBeFalse();
        clinic.Status.ShouldBe(ClinicStatus.Suspended);

        clinic.Resume(new DateOnly(2026, 9, 20), Grace, Now);
        clinic.Status.ShouldBe(ClinicStatus.Trial);
        clinic.StatusReason.ShouldBeNull();

        clinic.Cancel("Closed the business", Now);
        clinic.Status.ShouldBe(ClinicStatus.Cancelled);
        Should.Throw<BusinessRuleException>(() => clinic.Suspend("again", Now));

        // Resumed a month later, unpaid since 29 Sep and past the 7-day grace: read-only.
        clinic.Resume(new DateOnly(2026, 10, 30), Grace, Now);
        clinic.Status.ShouldBe(ClinicStatus.ReadOnly);
    }

    [Fact]
    public void Suspending_needs_a_reason_and_resuming_needs_a_closed_clinic()
    {
        var clinic = NewClinic();
        Should.Throw<ValidationFailedException>(() => clinic.Suspend("  ", Now));
        Should.Throw<BusinessRuleException>(() => clinic.Resume(Created, Grace, Now));
    }

    [Fact]
    public void A_trial_extends_before_the_first_payment_only()
    {
        var clinic = NewClinic();
        clinic.Evaluate(new DateOnly(2026, 10, 2), Grace, Now);
        clinic.Status.ShouldBe(ClinicStatus.PastDue);

        // Ended: the extension counts from today.
        clinic.ExtendTrial(7, new DateOnly(2026, 10, 2), Grace, Now);
        clinic.TrialEndsAt.ShouldBe(new DateOnly(2026, 10, 8));
        clinic.Status.ShouldBe(ClinicStatus.Trial);

        // Still running: it counts from its end.
        clinic.ExtendTrial(2, new DateOnly(2026, 10, 3), Grace, Now);
        clinic.TrialEndsAt.ShouldBe(new DateOnly(2026, 10, 10));

        clinic.ApplyPayment(new DateOnly(2026, 10, 3), 1, new DateOnly(2026, 10, 3), Grace, Now);
        Should.Throw<BusinessRuleException>(() => clinic.ExtendTrial(7, new DateOnly(2026, 10, 3), Grace, Now));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(37)]
    public void A_payment_covers_one_to_thirty_six_months(int months) =>
        Should.Throw<BusinessRuleException>(() => NewClinic().ApplyPayment(Created, months, Created, Grace, Now));

    [Fact]
    public void The_clinics_own_limits_win_over_the_plans()
    {
        var plan = new Plan("Standard", 39m, 2, 4, 10, null, true, 1);
        var clinic = NewClinic();
        clinic.EffectiveLimits(plan).ShouldBe(new ClinicLimits(2, 4, 10));

        clinic.OverrideLimits(null, 6, null);
        clinic.EffectiveLimits(plan).ShouldBe(new ClinicLimits(2, 6, 10));
    }
}

public sealed class ClinicCodeTests
{
    [Theory]
    [InlineData("greenfield")]
    [InlineData("corner-clinic-2")]
    [InlineData("abc")]
    public void A_code_is_three_to_thirty_lowercase_letters_digits_and_inner_hyphens(string code) =>
        ClinicCode.Problem(code).ShouldBeNull();

    [Theory]
    [InlineData("ab")]
    [InlineData("-clinic")]
    [InlineData("clinic-")]
    [InlineData("Clinic")]
    [InlineData("sh op")]
    [InlineData("clinic.one")]
    [InlineData("a-very-long-clinic-name-that-is-too-long")]
    public void Anything_else_is_refused(string code) =>
        ClinicCode.Problem(code).ShouldNotBeNull();

    [Theory]
    [InlineData("admin")]
    [InlineData("app")]
    [InlineData("www")]
    [InlineData("api")]
    public void The_platforms_own_addresses_are_reserved(string code) =>
        ClinicCode.Problem(code).ShouldBe("Reserved for Medzivo.");

    [Fact]
    public void A_database_name_comes_from_the_template_with_hyphens_as_underscores()
    {
        ClinicCode.DatabaseName("MediCore_Clinic_{code}", "corner-clinic").ShouldBe("MediCore_Clinic_corner_clinic");
        Should.Throw<ArgumentException>(() => ClinicCode.DatabaseName("MediCore_Clinic", "x"));
    }
}
