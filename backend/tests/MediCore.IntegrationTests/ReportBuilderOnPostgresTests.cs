using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Application.Features.Reports.Builder;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.IntegrationTests.Infrastructure;

namespace MediCore.IntegrationTests;

/// <summary>
/// A built report translated by EF Core and run by PostgreSQL. A report whose columns, grouping and
/// arithmetic are chosen at run time is an expression tree built by hand; the only way to know that it
/// becomes SQL is to run one against a real PostgreSQL and check the numbers.
/// </summary>
public sealed class ReportBuilderOnPostgresTests(TestDatabase database) : IAsyncLifetime
{
    private readonly string _city = ScopeExtensions.Unique("City ");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        await using var scope = database.Scope();
        scope.Get<BranchScope>().OpenAll();
        foreach (var gender in new[] { Gender.Female, Gender.Female, Gender.Male })
        {
            await scope.Get<PatientService>().CreateAsync(
                new SavePatientRequest(ScopeExtensions.Unique("Patient "), new DateOnly(1990, 1, 1), gender, "O+", null, null, null, null, _city, null, null, null, null, null, false, false), Ct);
        }
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    private async Task<ReportResultDto> RunAsync(ReportBlueprint blueprint, RolePermissionSet? asSomebody = null)
    {
        await using var scope = database.Scope();
        scope.Get<BranchScope>().OpenAll();
        scope.Get<TestCurrentUser>().Permissions = asSomebody ?? TestCurrentUser.SuperAdmin;
        var built = scope.Get<CustomReportService>().Open(blueprint);
        var dates = new Dictionary<string, string?> { ["from"] = "2026-01-01", ["to"] = "2027-12-31" };
        return await scope.Get<ReportsService>().RunAsync(built, new ReportArguments(dates), export: false, on: null, cancellationToken: Ct);
    }

    private static BlueprintColumn Column(string key, string? field = null, string? formula = null, bool group = false, string? aggregate = null, bool total = false) =>
        new() { Key = key, Field = field, Formula = formula, Group = group, Aggregate = aggregate, Total = total };

    [Fact]
    public async Task Rows_are_grouped_and_added_up_in_the_database()
    {
        var result = await RunAsync(new ReportBlueprint
        {
            Source = "patients",
            Columns =
            [
                Column("city", field: "city", group: true),
                Column("gender", field: "gender", group: true),
                Column("patients", field: "code", aggregate: ReportAggregates.Count),
                Column("visits", field: "consultations", aggregate: ReportAggregates.Sum, total: true),
            ],
            Sort = [new BlueprintSort { Key = "patients", Descending = true }],
        });

        var mine = result.Rows.Where(r => (string?)r["city"] == _city).ToList();
        mine.Count.ShouldBe(2);
        Convert.ToInt32(mine[0]["patients"], System.Globalization.CultureInfo.InvariantCulture).ShouldBe(2);
        Convert.ToInt32(mine[0]["visits"], System.Globalization.CultureInfo.InvariantCulture).ShouldBe(0);
    }

    [Fact]
    public async Task A_month_a_count_and_an_average_become_sql()
    {
        var result = await RunAsync(new ReportBlueprint
        {
            Source = "consultations",
            Columns =
            [
                Column("month", field: "visitDate", group: true) with { Grain = ReportGrains.Month },
                Column("many", field: "consultations", aggregate: ReportAggregates.Sum, total: true),
                Column("average", field: "consultations", aggregate: ReportAggregates.Average),
                Column("doctors", field: "doctorName", aggregate: ReportAggregates.CountDistinct),
            ],
        });

        result.Columns.Select(column => column.Key).ShouldBe(["month", "many", "average", "doctors"]);
    }

    [Fact]
    public async Task Somebody_without_the_sources_permission_runs_nothing_on_it() =>
        await Should.ThrowAsync<NotFoundException>(() => RunAsync(
            new ReportBlueprint { Source = "consultations", Columns = [Column("patient", field: "patientName")] },
            new RolePermissionSet(1, "Tester", false, new HashSet<string>([Permissions.Report.Patients], StringComparer.Ordinal))));

    [Fact]
    public async Task A_blueprint_that_cannot_be_answered_is_refused_before_it_is_run()
    {
        var problem = await Should.ThrowAsync<ValidationFailedException>(() => RunAsync(new ReportBlueprint
        {
            Source = "patients",
            Columns = [Column("city", field: "city", group: true), Column("code", field: "code")],
        }));
        problem.Message.ShouldContain("how it is worked out");
        await Should.ThrowAsync<ValidationFailedException>(() => RunAsync(new ReportBlueprint { Source = "patients", Columns = [Column("made-up", field: "nationalId")] }));
        await Should.ThrowAsync<ValidationFailedException>(() => RunAsync(new ReportBlueprint { Source = "patients", Columns = [Column("silly", formula: "fullName * 2")] }));
    }
}
