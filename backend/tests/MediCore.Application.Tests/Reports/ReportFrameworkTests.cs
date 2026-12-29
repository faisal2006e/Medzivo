using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Reports;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.Extensions.Time.Testing;
using NSubstitute;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Tests.Reports;

public sealed class ReportCatalogueTests
{
    /// <summary>The reports, as registered — descriptors only, so no database is needed.</summary>
    internal static IReadOnlyList<IReport> All() =>
    [
        new PatientRegisterReport(null!), new PatientDemographicsReport(null!), new AppointmentsByDoctorReport(null!), new FollowUpsDueReport(null!),
        new ConsultationsDailyReport(null!), new ConsultationsByDoctorReport(null!), new UnsignedConsultationsReport(null!), new DiagnosesReport(null!),
        new MedicinesPrescribedReport(null!), new LabTestsReport(null!), new LabTurnaroundReport(null!), new AbnormalResultsReport(null!),
    ];

    [Fact]
    public void The_catalogue_is_valid()
    {
        var reports = All();
        Should.NotThrow(() => ReportCatalogValidator.Validate(reports));
        reports.Select(r => r.Descriptor.Id).ShouldBe(
        [
            "patient-register", "patient-demographics", "appointments-by-doctor", "follow-ups-due", "consultations-daily", "consultations-by-doctor",
            "unsigned-consultations", "diagnoses", "medicines-prescribed", "lab-tests", "lab-turnaround", "lab-abnormal",
        ]);
    }

    [Fact]
    public void A_report_that_names_what_patients_have_needs_more_than_the_patient_reports()
    {
        var byId = All().ToDictionary(r => r.Descriptor.Id, r => r.Descriptor);
        byId["patient-register"].Permissions.ShouldBe([P.Report.Patients]);
        foreach (var id in new[] { "consultations-daily", "diagnoses", "medicines-prescribed" })
        {
            byId[id].Permissions.ShouldContain(P.Report.Clinical);
        }

        byId["lab-abnormal"].Permissions.ShouldContain(P.Report.Laboratory);
    }

    [Fact]
    public void A_broken_catalogue_stops_the_app_with_every_problem_named()
    {
        var broken = new[]
        {
            Fake(new ReportDescriptor { Id = "twice", Name = "A", Category = ReportCategories.Patients, Description = "", Icon = "report", Permissions = [P.Report.Patients] }),
            Fake(new ReportDescriptor { Id = "twice", Name = "B", Category = "gossip", Description = "", Icon = "report", Permissions = ["Report.Everything"] }),
            Fake(new ReportDescriptor
            {
                Id = "odd",
                Name = "C",
                Category = ReportCategories.Patients,
                Description = "",
                Icon = "report",
                Permissions = [],
                Parameters = [new("weather"), new(ReportParameterKinds.DateRange, true, "fortnight"), new(ReportParameterKinds.Branch), new(ReportParameterKinds.Branch)],
            }),
        };

        var message = Should.Throw<InvalidOperationException>(() => ReportCatalogValidator.Validate(broken)).Message;
        message.ShouldContain("'twice' is used twice");
        message.ShouldContain("unknown category 'gossip'");
        message.ShouldContain("unknown permission 'Report.Everything'");
        message.ShouldContain("'odd' names no permission");
        message.ShouldContain("unknown parameter kind 'weather'");
        message.ShouldContain("unknown preset 'fortnight'");
        message.ShouldContain("asks the same question twice");
    }

    [Fact]
    public void Columns_are_checked_when_a_report_answers()
    {
        var descriptor = All()[0].Descriptor;
        ReportCatalogValidator.ColumnProblems(descriptor,
        [
            new("a", "A"),
            new("a", "Again"),
            new("b", "B", "colour"),
            new("c", "C", ReportColumnTypes.Status),
            new("d", "D", Requires: "Nobody.Has"),
        ]).Count().ShouldBe(4);
    }

    private static IReport Fake(ReportDescriptor descriptor)
    {
        var report = Substitute.For<IReport>();
        report.Descriptor.Returns(descriptor);
        return report;
    }
}

public sealed class ReportParameterTests
{
    private static readonly DateOnly Today = new(2026, 9, 14);

    [Theory]
    [InlineData("today", "2026-09-14", "2026-09-14")]
    [InlineData("yesterday", "2026-09-13", "2026-09-13")]
    [InlineData("week", "2026-09-08", "2026-09-14")]
    [InlineData("month", "2026-09-01", "2026-09-14")]
    [InlineData("lastMonth", "2026-08-01", "2026-08-31")]
    [InlineData("year", "2026-01-01", "2026-09-14")]
    public void A_preset_is_days_of_the_business_calendar(string preset, string from, string to) =>
        ReportParameterKinds.Preset(preset, Today).ShouldBe((DateOnly.Parse(from, System.Globalization.CultureInfo.InvariantCulture), DateOnly.Parse(to, System.Globalization.CultureInfo.InvariantCulture)));

    [Fact]
    public void Last_month_from_the_first_of_january_is_december() =>
        ReportParameterKinds.Preset("lastMonth", new DateOnly(2027, 1, 1)).ShouldBe((new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 31)));

    [Fact]
    public void Nothing_sent_takes_the_reports_own_preset()
    {
        var (run, arguments) = Bind(new ReportParameter(ReportParameterKinds.DateRange, true, "month"), []);
        Should.NotThrow(arguments.ThrowIfAny);
        (run.From, run.To).ShouldBe((new DateOnly(2026, 9, 1), Today));
    }

    [Theory]
    [InlineData("2026-09-10", "2026-09-01", "to")]
    [InlineData("01/09/2026", "2026-09-14", "from")]
    [InlineData("2024-09-01", "2026-09-14", "to")]
    [InlineData("2026-09-01", null, "to")]
    public void A_bad_range_is_a_field_error(string? from, string? to, string field)
    {
        var (_, arguments) = Bind(new ReportParameter(ReportParameterKinds.DateRange, true, "month"), new() { ["from"] = from, ["to"] = to });
        Should.Throw<ValidationFailedException>(arguments.ThrowIfAny).Fields!.ShouldContainKey(field);
    }

    [Fact]
    public void Two_years_and_a_day_is_the_longest_range()
    {
        var (_, fits) = Bind(new ReportParameter(ReportParameterKinds.DateRange, true), new() { ["from"] = "2024-09-13", ["to"] = "2026-09-14" });
        Should.NotThrow(fits.ThrowIfAny);
        var (_, tooLong) = Bind(new ReportParameter(ReportParameterKinds.DateRange, true), new() { ["from"] = "2024-09-12", ["to"] = "2026-09-14" });
        Should.Throw<ValidationFailedException>(tooLong.ThrowIfAny);
    }

    [Fact]
    public void Ids_and_months_are_typed_or_refused()
    {
        var (run, arguments) = Bind(
            [new(ReportParameterKinds.Branch), new(ReportParameterKinds.Month, true)],
            new() { ["branchId"] = "12", ["month"] = "2026-02" });
        Should.NotThrow(arguments.ThrowIfAny);
        (run.BranchId, run.Month).ShouldBe((12, new DateOnly(2026, 2, 1)));

        var (_, refused) = Bind(
            [new(ReportParameterKinds.Branch), new(ReportParameterKinds.Month, true)],
            new() { ["branchId"] = "-3", ["month"] = "Feb" });
        Should.Throw<ValidationFailedException>(refused.ThrowIfAny).Fields!.Keys.ShouldBe(["branchId", "month"], ignoreOrder: true);
    }

    [Fact]
    public void Arguments_come_from_a_flat_json_object()
    {
        using var json = System.Text.Json.JsonDocument.Parse("""{"from":"2026-09-01","branchId":7,"nested":{"x":1},"flag":true}""");
        var arguments = ReportArguments.FromJson(json.RootElement);
        (arguments.Text("from"), arguments.Id("branchId"), arguments.Text("nested"), arguments.Text("flag")).ShouldBe(("2026-09-01", 7, null, "true"));
        ReportArguments.FromJson(default).Raw.ShouldBeEmpty();
    }

    private static (ReportRun Run, ReportArguments Arguments) Bind(ReportParameter parameter, Dictionary<string, string?> values) => Bind([parameter], values);

    private static (ReportRun Run, ReportArguments Arguments) Bind(IReadOnlyList<ReportParameter> parameters, Dictionary<string, string?> values)
    {
        var arguments = new ReportArguments(values);
        var run = new ReportRun { Today = Today, Zone = TimeZoneInfo.Utc, Permissions = new RolePermissionSet(1, "Test", false, new HashSet<string>()), MaxRows = 10 };
        foreach (var parameter in parameters)
        {
            run = ReportParameterKinds.All[parameter.Kind].Bind(run, parameter, arguments);
        }

        return (run, arguments);
    }
}

public sealed class ReportsServiceTests
{
    private readonly IAuditWriter audit = Substitute.For<IAuditWriter>();

    [Fact]
    public async Task Rows_are_projected_onto_the_columns_the_caller_may_see()
    {
        var service = Service([P.Report.Patients], new FakeReport(3));
        var result = await service.RunAsync("fake", Arguments(), export: false, TestContext.Current.CancellationToken);

        result.Columns.Select(c => c.Key).ShouldBe(["name", "amount"]);
        result.Rows.ShouldAllBe(row => row.Keys.Order().SequenceEqual(new[] { "amount", "name" }));
        result.Totals.Keys.ShouldBe(["amount"]); // not "cost" (hidden) nor "name" (not a totalled column)
        result.Summary.Select(f => f.Key).ShouldBe(["count"]);
        result.Truncated.ShouldBeFalse();
        result.TotalRows.ShouldBe(3);

        var withCost = await Service([P.Report.Patients, P.Lab.View], new FakeReport(3)).RunAsync("fake", Arguments(), false, TestContext.Current.CancellationToken);
        withCost.Columns.Select(c => c.Key).ShouldBe(["name", "amount", "cost"]);
        withCost.Totals.Keys.ShouldBe(["amount", "cost"], ignoreOrder: true);
        withCost.Summary.Select(f => f.Key).ShouldBe(["count", "margin"]);
    }

    [Fact]
    public async Task More_than_ten_thousand_rows_are_cut_and_the_cut_is_said()
    {
        var result = await Service([P.Report.Patients], new FakeReport(ReportsService.MaxRows + 1)).RunAsync("fake", Arguments(), false, TestContext.Current.CancellationToken);
        result.Rows.Count.ShouldBe(ReportsService.MaxRows);
        result.Truncated.ShouldBeTrue();
        result.TotalRows.ShouldBe(12_345);
        result.Note.ShouldBe("Showing the first 10,000 of 12,345 rows. Narrow the choices to see the rest.");
    }

    [Fact]
    public async Task An_unknown_report_and_a_forbidden_one_are_both_not_found_and_export_needs_Report_Export()
    {
        var service = Service([P.Report.Laboratory], new FakeReport(1));
        await Should.ThrowAsync<NotFoundException>(() => service.RunAsync("fake", Arguments(), false, TestContext.Current.CancellationToken));
        await Should.ThrowAsync<NotFoundException>(() => service.RunAsync("nope", Arguments(), false, TestContext.Current.CancellationToken));

        var seller = Service([P.Report.Patients], new FakeReport(1));
        var denied = await Should.ThrowAsync<ForbiddenException>(() => seller.RunAsync("fake", Arguments(), export: true, TestContext.Current.CancellationToken));
        ((IEnumerable<string>)denied.Meta!["requiredPermissions"]!).ShouldBe([P.Report.Export]);
    }

    [Fact]
    public async Task Every_run_and_export_is_audited_with_its_choices()
    {
        await Service([P.Report.Patients, P.Report.Export], new FakeReport(2)).RunAsync("fake", Arguments(("from", "2026-09-01"), ("to", "2026-09-14")), export: true, TestContext.Current.CancellationToken);
        audit.Received(1).Log(Arg.Is<AuditEvent>(e => e.Action == AuditActions.ReportExported && e.Module == "Reports" && e.RecordId == "fake"));

        await Service([P.Report.Patients], new FakeReport(2)).RunAsync("fake", Arguments(), export: false, TestContext.Current.CancellationToken);
        audit.Received(1).Log(Arg.Is<AuditEvent>(e => e.Action == AuditActions.ReportRun));
    }

    [Fact]
    public async Task The_catalogue_lists_only_what_the_caller_may_run()
    {
        var catalogue = await Service([P.Report.Patients], [.. ReportCatalogueTests.All()]).CatalogAsync(TestContext.Current.CancellationToken);
        catalogue.CanExport.ShouldBeFalse();
        catalogue.Reports.ShouldAllBe(r => r.Category == ReportCategories.Patients);
        catalogue.Reports.ShouldNotBeEmpty();
        catalogue.Reports.First(r => r.Id == "patient-register").Parameters[0].Arguments.ShouldBe(["from", "to"]);
    }

    private ReportsService Service(string[] permissions, params IReport[] reports)
    {
        var granted = Substitute.For<ICurrentPermissions>();
        granted.GetAsync(Arg.Any<CancellationToken>()).Returns(new RolePermissionSet(2, "Test", false, permissions.ToHashSet()));
        var user = Substitute.For<ICurrentUser>();
        user.UserId.Returns(5);
        user.UserName.Returns("tester");
        var clock = Substitute.For<IBusinessClock>();
        clock.TodayAsync(Arg.Any<CancellationToken>()).Returns(new DateOnly(2026, 9, 14));
        var settings = Substitute.For<ISettingsService>();
        settings.GetAsync<RegionalSettings>(Arg.Any<CancellationToken>()).Returns(new RegionalSettings());
        // No built reports: this is about the framework every report goes through, not about blueprints.
        var built = Substitute.For<IBuiltReports>();
        built.AvailableAsync(Arg.Any<CancellationToken>()).Returns(Array.Empty<IReport>());
        built.FindAsync(Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns((IReport?)null);
        return new ReportsService(reports, built, Substitute.For<IAppDbContext>(), granted, user, clock, settings, audit, new FakeTimeProvider());
    }

    private static ReportArguments Arguments(params (string Key, string Value)[] values) =>
        new(values.ToDictionary(v => v.Key, v => (string?)v.Value));

    /// <summary>A report that answers with <c>count</c> rows, each carrying a value no column declares.</summary>
    private sealed class FakeReport(int count) : IReport
    {
        public ReportDescriptor Descriptor { get; } = new()
        {
            Id = "fake",
            Name = "Fake",
            Category = ReportCategories.Patients,
            Description = "For tests",
            Icon = "report",
            Permissions = [P.Report.Patients],
            Parameters = [new(ReportParameterKinds.DateRange, true, "month")],
        };

        public Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default) => Task.FromResult(new ReportData
        {
            Columns =
            [
                new("name", "Name"),
                new("amount", "Amount", ReportColumnTypes.Money, Total: true),
                new("cost", "Cost", ReportColumnTypes.Money, Total: true, Requires: P.Lab.View),
            ],
            Rows = Enumerable.Range(1, Math.Min(count, run.MaxRows + 1))
                .Select(i => (IReadOnlyDictionary<string, object?>)new Dictionary<string, object?> { ["name"] = $"Row {i}", ["amount"] = 1m, ["cost"] = 0.5m, ["secret"] = "never sent" })
                .ToList(),
            TotalRows = count > run.MaxRows ? 12_345 : count,
            Totals = new Dictionary<string, object?> { ["name"] = "not a total", ["amount"] = (decimal)count, ["cost"] = count / 2m },
            Summary = [new("count", "Rows", count, ReportColumnTypes.Number), new("margin", "Margin", 50m, ReportColumnTypes.Percent, Requires: P.Lab.View)],
        });
    }
}
