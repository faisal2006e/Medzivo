using System.Net;
using System.Net.Http.Json;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>
/// Who sees whose records: branches inside a clinic, patients on the portal, and private files.
/// Clinics against each other are PlatformApiTests' and StorageApiTests' (each has its own database).
/// </summary>
public sealed class ClinicalIsolationApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static readonly byte[] Pdf = "%PDF-1.4\n% a report\n"u8.ToArray();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_branchs_records_are_closed_to_another_branch_except_in_an_emergency()
    {
        using var admin = await factory.AdminClientAsync();
        var (north, south) = (await BranchAsync(admin), await BranchAsync(admin));
        var here = await factory.StaffAsync("Doctor", north);
        var there = await factory.StaffAsync("Doctor", south);
        var patient = Id(await PatientAsync(here.Client, branchId: north));
        var encounter = Id(await here.Client.PostAsJsonAsync("/api/encounters", new { patientId = patient }, Ct).OkAsync());
        var prescription = Id(await here.Client.PostAsJsonAsync("/api/prescriptions", new { patientId = patient, items = new[] { new { medicineName = "Paracetamol", dose = "1", frequency = "Twice a day", duration = "3 days" } } }, Ct).OkAsync());
        await here.Client.PostAsJsonAsync("/api/vitals", new { patientId = patient, pulse = 70 }, Ct).OkAsync();
        using var form = Upload(Pdf, "report.pdf", "application/pdf", ("patientId", $"{patient}"), ("title", "Scan"), ("type", "imaging"), ("access", "clinical"));
        var document = Id(await here.Client.PostAsync("/api/documents", form, Ct).OkAsync());

        string[] records = [$"/api/encounters/{encounter}", $"/api/prescriptions/{prescription}", $"/api/documents/{document}"];
        foreach (var url in records)
        {
            await here.Client.GetAsync(url, Ct).OkAsync();
            await there.Client.GetAsync(url, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        }

        foreach (var url in new[] { $"/api/print/consultation/{encounter}", $"/api/print/prescription/{prescription}" })
        {
            await there.Client.GetAsync(url, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        }

        // Neither the lists nor their counts give anything away.
        foreach (var grid in new[] { "encounters", "prescriptions", "documents", "vitals" })
        {
            (await there.Client.GetAsync($"/api/{grid}?patientId={patient}", Ct).OkAsync())["totalRecords"]!.GetValue<int>().ShouldBe(0, grid);
            (await here.Client.GetAsync($"/api/{grid}?patientId={patient}", Ct).OkAsync())["totalRecords"]!.GetValue<int>().ShouldBe(1, grid);
        }

        // Nor may they write at a branch that is not theirs.
        await there.Client.PostAsJsonAsync("/api/encounters", new { patientId = patient, branchId = north }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);

        // An emergency opens this patient, with a reason, on the record.
        await there.Client.PostAsJsonAsync($"/api/patients/{patient}/emergency-access", new { reason = "" }, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        await there.Client.PostAsJsonAsync($"/api/patients/{patient}/emergency-access", new { reason = "Unconscious on arrival, no history available" }, Ct).OkAsync();
        foreach (var url in records)
        {
            await there.Client.GetAsync(url, Ct).OkAsync();
        }

        var log = (await admin.GetAsync($"/api/record-accesses?endRow=100&patientId={patient}", Ct).OkAsync()).ToJsonString();
        log.ShouldContain("Unconscious on arrival");
    }

    [Fact]
    public async Task The_database_context_gives_a_scope_nobody_opened_no_clinical_record()
    {
        var doctor = await factory.StaffAsync("Doctor");
        var patient = Id(await PatientAsync(doctor.Client));
        await doctor.Client.PostAsJsonAsync("/api/encounters", new { patientId = patient }, Ct).OkAsync();

        await using var closed = factory.Services.CreateAsyncScope();
        var db = closed.ServiceProvider.GetRequiredService<AppDbContext>();
        (await db.Encounters.CountAsync(Ct)).ShouldBe(0);

        closed.ServiceProvider.GetRequiredService<BranchScope>().OpenPatient(patient);
        (await db.Encounters.Select(e => e.PatientId).ToListAsync(Ct)).ShouldBe([patient]);
        closed.ServiceProvider.GetRequiredService<BranchScope>().OpenAll();
        (await db.Encounters.CountAsync(Ct)).ShouldBeGreaterThan(0);
    }

    [Fact]
    public async Task A_patient_on_the_portal_sees_their_own_records_and_no_clinic_screen()
    {
        using var admin = await factory.AdminClientAsync();
        var doctor = await factory.StaffAsync("Doctor");
        var ids = new List<(int Patient, int Encounter, int Document)>();
        foreach (var _ in new[] { "one", "two" })
        {
            var patient = Id(await PatientAsync(admin));
            await admin.PostAsJsonAsync($"/api/patients/{patient}/consents", new { type = "portalAccess", givenBy = "The patient" }, Ct).OkAsync();
            var encounter = await doctor.Client.PostAsJsonAsync("/api/encounters", new { patientId = patient }, Ct).OkAsync();
            await doctor.Client.PutAsJsonAsync($"/api/encounters/{Id(encounter)}", new
            {
                chiefComplaint = "Headache", assessment = "Tension headache", treatmentPlan = "Rest", rowVersion = encounter["rowVersion"]!.GetValue<string>(),
                diagnoses = new[] { new { name = "Tension headache", isPrimary = true, isConfirmed = true } },
            }, Ct).OkAsync();
            await doctor.Client.PostAsync($"/api/encounters/{Id(encounter)}/sign", null, Ct).OkAsync();
            await doctor.Client.PostAsync($"/api/encounters/{Id(encounter)}/release", null, Ct).OkAsync();
            using var form = Upload(Pdf, "report.pdf", "application/pdf", ("patientId", $"{patient}"), ("title", "Scan"), ("type", "imaging"), ("access", "clinical"));
            var document = Id(await doctor.Client.PostAsync("/api/documents", form, Ct).OkAsync());
            await doctor.Client.PostAsync($"/api/documents/{document}/verify", null, Ct).OkAsync();
            await doctor.Client.PostAsync($"/api/documents/{document}/release", null, Ct).OkAsync();
            ids.Add((patient, Id(encounter), document));
        }

        using var portal = await ClinicalWorkflowApiTests.PortalAsync(factory, admin, ids[0].Patient);
        await portal.GetAsync($"/api/portal/records/consultation/{ids[0].Encounter}", Ct).OkAsync();
        await portal.GetAsync($"/api/portal/records/consultation/{ids[1].Encounter}", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await portal.PostAsync($"/api/portal/documents/{ids[1].Document}/link", null, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        var link = (await portal.PostAsync($"/api/portal/documents/{ids[0].Document}/link", null, Ct).OkAsync())["url"]!.GetValue<string>();
        using var opened = await portal.GetAsync(link, Ct);
        (await opened.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(Pdf);

        // The portal's cookie opens no clinic endpoint, and a clinic user's token opens no portal one.
        foreach (var url in new[] { $"/api/patients/{ids[0].Patient}", "/api/auth/me", "/api/patients" })
        {
            (await portal.GetAsync(url, Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized, url);
        }

        (await doctor.Client.GetAsync("/api/portal/overview", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        (await factory.NewClient().GetAsync("/api/portal/me", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_file_opens_by_a_sealed_link_only_and_never_runs_in_the_browser()
    {
        var doctor = await factory.StaffAsync("Doctor");
        var nurse = await factory.StaffAsync("Nurse");
        var patient = Id(await PatientAsync(doctor.Client));
        using var form = Upload(Pdf, "blood result.pdf", "application/pdf", ("patientId", $"{patient}"), ("title", "Restricted result"), ("type", "labReport"), ("access", "restricted"));
        var document = Id(await doctor.Client.PostAsync("/api/documents", form, Ct).OkAsync());

        // Restricted: the nurse is not shown that it exists.
        await nurse.Client.GetAsync($"/api/documents/{document}", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await nurse.Client.PostAsync($"/api/documents/{document}/link", null, Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);

        var url = (await doctor.Client.PostAsync($"/api/documents/{document}/link", null, Ct).OkAsync())["url"]!.GetValue<string>();
        using var file = await factory.NewClient().GetAsync(url, Ct);
        file.StatusCode.ShouldBe(HttpStatusCode.OK);
        file.Headers.GetValues("Content-Security-Policy").Single().ShouldContain("default-src 'none'");
        file.Headers.GetValues("X-Content-Type-Options").Single().ShouldBe("nosniff");
        file.Headers.CacheControl!.NoStore.ShouldBeTrue();
        file.Content.Headers.ContentDisposition!.DispositionType.ShouldBe("inline");

        var last = url[^1] == '0' ? '1' : '0';
        (await factory.NewClient().GetAsync(url[..^1] + last, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        // A page dressed up as a report is not taken in.
        using var script = Upload("<html><script>alert(1)</script>"u8.ToArray(), "report.pdf", "application/pdf", ("patientId", $"{patient}"), ("title", "Trick"), ("type", "other"), ("access", "clinical"));
        (await doctor.Client.PostAsync("/api/documents", script, Ct)).StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }
}
