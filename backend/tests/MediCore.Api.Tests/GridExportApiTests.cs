using System.Globalization;
using System.Net;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// The Export button on a list screen, as the browser sends it (docs/11 §0.1): the grid's own
/// filters, sort and ticked columns, `export=true`, and a row window of exactly the cap the server
/// gave the grid. A list screen's export had no test of its own until one stopped working.
/// </summary>
public sealed class GridExportApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_patients_export_sends_what_the_grid_is_showing_and_gets_every_matching_row()
    {
        using var admin = await factory.AdminClientAsync();
        var tag = Tag();
        for (var n = 1; n <= 3; n++)
        {
            await PatientAsync(admin, $"Export {tag} {n}");
        }

        // What the grid was given: the cap the export asks for comes from here, not from a guess.
        var access = await admin.GetAsync("/api/grid-column-access/me/patients", Ct).OkAsync();
        var cap = access["maxExportRows"]!.GetValue<int>();
        cap.ShouldBeGreaterThan(0);

        var filters = Uri.EscapeDataString($$"""[{"col":"fullName","type":"startsWith","value":"Export {{tag}}"}]""");
        var columns = "code,fullName,phone,isActive";
        var query = $"/api/patients?startRow=0&endRow={cap.ToString(CultureInfo.InvariantCulture)}&export=true"
            + $"&sortColumn=fullName&sortDirection=asc&filters={filters}&columns={columns}";

        var exported = await admin.GetAsync(query, Ct).OkAsync();
        exported["recordsFiltered"]!.GetValue<int>().ShouldBe(3);
        exported["data"]!.AsArray().Count.ShouldBe(3);

        // Every ticked column comes back, so the file has the columns the user chose.
        var first = exported["data"]!.AsArray()[0]!.AsObject().Select(p => p.Key).ToList();
        foreach (var field in columns.Split(','))
        {
            first.ShouldContain(field);
        }

        // Without `export=true` that window is refused: the export flag is what raises the cap.
        await admin.GetAsync($"/api/patients?startRow=0&endRow={cap}", Ct)
            .FailAsync(HttpStatusCode.BadRequest, ErrorCodes.GridPageTooLarge);
    }
}
