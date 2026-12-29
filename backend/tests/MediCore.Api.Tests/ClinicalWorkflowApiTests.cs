using MediCore.Application.Features.Printing;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using MediCore.Api.Tests.Infrastructure;
using MediCore.Domain.Common;
using Npgsql;
using static MediCore.Api.Tests.Infrastructure.ApiData;

namespace MediCore.Api.Tests;

/// <summary>One visit from the front desk to the patient's own screen, and what a signed record withstands.</summary>
public sealed class ClinicalWorkflowApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Notes(JsonNode encounter, string assessment = "Acute bronchitis", params object[] diagnoses) => new
    {
        chiefComplaint = "Cough for five days", symptoms = "Cough, mild fever", historyOfPresentIllness = "Dry, worse at night", examination = "Scattered wheeze",
        assessment, treatmentPlan = "Rest and fluids", advice = "Come back if short of breath", doctorNotes = "Private: anxious about work",
        diagnoses = diagnoses.Length > 0 ? diagnoses : [new { diagnosisId = (int?)null, code = "J20.9", name = "Acute bronchitis", isPrimary = true, isConfirmed = false }],
        rowVersion = encounter["rowVersion"]!.GetValue<string>(),
    };

    private static object Medicine(string name) => new { medicineName = name, strength = "500 mg", form = "Capsule", dose = "1", route = "Oral", frequency = "3 times a day", duration = "5 days", quantity = "15", meal = "afterMeal" };

    private async Task<(Staff Doctor, int Patient, JsonNode Encounter)> VisitAsync()
    {
        var doctor = await factory.StaffAsync("Doctor");
        var patient = Id(await PatientAsync(doctor.Client));
        var encounter = await doctor.Client.PostAsJsonAsync("/api/encounters", new { patientId = patient }, Ct).OkAsync();
        return (doctor, patient, encounter);
    }

    private async Task<JsonNode> SignedAsync(HttpClient doctor, JsonNode encounter)
    {
        var saved = await doctor.PutAsJsonAsync($"/api/encounters/{Id(encounter)}", Notes(encounter), Ct).OkAsync();
        return await doctor.PostAsync($"/api/encounters/{Id(saved)}/sign", null, Ct).OkAsync();
    }

    [Fact]
    public async Task A_prescription_prints_in_two_columns_and_two_languages()
    {
        using var admin = await factory.AdminClientAsync();
        var doctor = await factory.StaffAsync("Doctor");
        var patient = Id(await PatientAsync(admin));
        (await doctor.Client.GetAsync($"/api/prescriptions/writing?doctorId={doctor.DoctorId}", Ct).OkAsync())["urdu"]!.GetValue<bool>().ShouldBeFalse();

        // A pad in two columns with Urdu, and the same doctor given it.
        object Pad(double side) => new { name = "Pad " + Tag(), widthMm = 210, heightMm = 297, body = new { xMm = 10, yMm = 73, widthMm = 190, heightMm = 185, fontPt = 11, font = "times", layout = "columns", sideMm = side, urdu = true }, elements = Array.Empty<object>() };
        await admin.PostAsJsonAsync("/api/letter-pads", Pad(150), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        var pad = await admin.PostAsJsonAsync("/api/letter-pads", Pad(47), Ct).OkAsync();
        var card = (await admin.GetAsync($"/api/doctors/{doctor.DoctorId}", Ct).OkAsync()).AsObject();
        card["letterPadId"] = Id(pad);
        await admin.PutAsJsonAsync($"/api/doctors/{doctor.DoctorId}", card, Ct).OkAsync();
        (await doctor.Client.GetAsync($"/api/prescriptions/writing?doctorId={doctor.DoctorId}", Ct).OkAsync())["urdu"]!.GetValue<bool>().ShouldBeTrue();

        // Urdu advice has to go with a line of English.
        object Body(string notes, string urdu) => new { patientId = patient, notes, notesUrdu = urdu, items = new[] { new { medicineName = "Ascard", form = "Tablet", dose = "1 tab", route = "Oral", frequency = "once daily", meal = "any", instructionsUrdu = "ایک گولی دن میں ایک بار" } } };
        await doctor.Client.PostAsJsonAsync("/api/prescriptions", Body("One", "\nدو"), Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);
        var saved = await doctor.Client.PostAsJsonAsync("/api/prescriptions", Body("One\n\nTwo", "\n\nدو"), Ct).OkAsync();
        saved["notes"]!.GetValue<string>().ShouldBe("One\nTwo");
        saved["notesUrdu"]!.GetValue<string>().ShouldBe("\nدو");

        var rx = (await doctor.Client.GetAsync($"/api/print/prescription/{Id(saved)}", Ct).OkAsync())["rx"]!;
        rx["medicines"]![0]!["taken"]!.GetValue<string>().ShouldBe("once daily");
        rx["medicines"]![0]!["urdu"]!.GetValue<string>().ShouldBe("ایک گولی دن میں ایک بار");
        rx["advice"]!.AsArray().Count.ShouldBe(2);
        rx["advice"]![1]!["urdu"]!.GetValue<string>().ShouldBe("دو");
    }

    [Theory]
    [InlineData("2026-12-27", "2027-03-27", "After 3 months (27 Mar 2027)", "۳ ماہ بعد (۲۷ مارچ ۲۰۲۷)")]
    [InlineData("2026-12-27", "2027-01-03", "After 1 week (3 Jan 2027)", "۱ ہفتہ بعد (۳ جنوری ۲۰۲۷)")]
    [InlineData("2026-12-27", "2027-01-05", "After 9 days (5 Jan 2027)", "۹ دن بعد (۵ جنوری ۲۰۲۷)")]
    [InlineData("2026-12-27", "2026-12-27", "27 Dec 2026", "۲۷ دسمبر ۲۰۲۶")]
    public void A_follow_up_is_said_in_both_languages(string from, string due, string english, string urdu) =>
        PrintService.ComeBack(DateOnly.Parse(from, System.Globalization.CultureInfo.InvariantCulture), DateOnly.Parse(due, System.Globalization.CultureInfo.InvariantCulture)).ShouldBe(new PrintPairDto(english, urdu));

    [Fact]
    public async Task A_visit_goes_from_booking_to_the_patients_own_screen()
    {
        var doctor = await factory.StaffAsync("Doctor");
        var desk = await factory.StaffAsync("Receptionist");
        var nurse = await factory.StaffAsync("Nurse");
        var lab = await factory.StaffAsync("Lab Technician");

        // The front desk registers, books and checks in — and reads no clinical record.
        var patient = Id(await PatientAsync(desk.Client));
        var booked = await desk.Client.PostAsJsonAsync("/api/appointments", new { patientId = patient, doctorId = doctor.DoctorId, startsAt = DateTime.UtcNow.AddMinutes(30), reason = "Cough" }, Ct).OkAsync();
        (await desk.Client.PostAsync($"/api/appointments/{Id(booked)}/check-in", null, Ct).OkAsync())["status"]!.GetValue<string>().ShouldBe("checkedIn");
        await desk.Client.GetAsync($"/api/patients/{patient}/timeline", Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);

        // The nurse: an allergy, and vitals whose BMI is worked out.
        await nurse.Client.PostAsJsonAsync($"/api/patients/{patient}/allergies", new { substance = "Penicillin", category = "drug", severity = "severe", reaction = "Rash", isActive = true }, Ct).OkAsync();
        var vitals = await nurse.Client.PostAsJsonAsync("/api/vitals", new { patientId = patient, systolic = 122, diastolic = 78, pulse = 84, temperatureC = "37.8", weightKg = "70", heightCm = "175" }, Ct).OkAsync();
        Dec(vitals[0]!["bmi"]).ShouldBe(22.9m);

        // The doctor writes the consultation from the appointment.
        var encounter = await doctor.Client.PostAsJsonAsync("/api/encounters", new { appointmentId = Id(booked) }, Ct).OkAsync();
        encounter["patientId"]!.GetValue<int>().ShouldBe(patient);

        // A medicine the patient is allergic to is stopped until the doctor says why.
        // A medicine with no word on how it is taken cannot be signed.
        var bare = await doctor.Client.PostAsJsonAsync("/api/prescriptions", new { patientId = patient, items = new[] { new { medicineName = "Paracetamol" } } }, Ct).OkAsync();
        await doctor.Client.PostAsJsonAsync($"/api/prescriptions/{Id(bare)}/sign", new { }, Ct).FailAsync(HttpStatusCode.BadRequest, ErrorCodes.ValidationError);

        var draft = await doctor.Client.PostAsJsonAsync("/api/prescriptions", new { patientId = patient, encounterId = Id(encounter), items = new[] { Medicine("Penicillin V") } }, Ct).OkAsync();
        await doctor.Client.PostAsJsonAsync($"/api/prescriptions/{Id(draft)}/sign", new { }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.AllergyConflict);
        await nurse.Client.PostAsJsonAsync($"/api/prescriptions/{Id(draft)}/sign", new { }, Ct).FailAsync(HttpStatusCode.Forbidden, ErrorCodes.Forbidden);
        var changed = await doctor.Client.PutAsJsonAsync($"/api/prescriptions/{Id(draft)}", new { patientId = patient, items = new[] { Medicine("Doxycycline") }, rowVersion = draft["rowVersion"]!.GetValue<string>() }, Ct).OkAsync();
        var prescription = await doctor.Client.PostAsJsonAsync($"/api/prescriptions/{Id(changed)}/sign", new { }, Ct).OkAsync();
        prescription["status"]!.GetValue<string>().ShouldBe("signed");

        // The laboratory: whoever enters a result does not verify it, and the doctor who asked is told.
        var test = (await doctor.Client.GetAsync("/api/catalog/lab-tests/lookup?search=haemoglobin", Ct).OkAsync())["items"]!.AsArray();
        test.Count.ShouldBeGreaterThan(0);
        var testId = int.Parse(test[0]!["value"]!.GetValue<string>(), System.Globalization.CultureInfo.InvariantCulture);
        var order = await doctor.Client.PostAsJsonAsync("/api/lab-orders", new { patientId = patient, encounterId = Id(encounter), isUrgent = true, testIds = new[] { testId } }, Ct).OkAsync();
        var path = $"/api/lab-orders/{Id(order)}";
        await lab.Client.PostAsJsonAsync($"{path}/collect", new { sampleInfo = "Venous blood" }, Ct).OkAsync();
        var started = await lab.Client.PostAsync($"{path}/start", null, Ct).OkAsync();
        await lab.Client.PutAsJsonAsync($"{path}/results", new { results = new[] { new { itemId = Id(started["items"]![0]!), result = "8.1" } }, rowVersion = started["rowVersion"]!.GetValue<string>() }, Ct).OkAsync();
        (await lab.Client.PostAsync($"{path}/verify", null, Ct)).StatusCode.ShouldNotBe(HttpStatusCode.OK);
        (await doctor.Client.GetAsync("/api/lab-orders/notices", Ct).OkAsync()).AsArray().ShouldBeEmpty();
        var verified = await doctor.Client.PostAsync($"{path}/verify", null, Ct).OkAsync();
        verified["items"]![0]!["flag"].ShouldNotBeNull();
        (await doctor.Client.GetAsync("/api/lab-orders/notices", Ct).OkAsync()).AsArray().Count.ShouldBe(1);
        await doctor.Client.GetAsync(path, Ct).OkAsync();
        (await doctor.Client.GetAsync("/api/lab-orders/notices", Ct).OkAsync()).AsArray().ShouldBeEmpty();

        var signed = await SignedAsync(doctor.Client, encounter);
        signed["status"]!.GetValue<string>().ShouldBe("signed");
        signed["isIntact"]!.GetValue<bool>().ShouldBeTrue();

        // Printing: every kind has its page, on the doctor's letter pad.
        foreach (var (kind, id) in new[] { ("consultation", Id(signed)), ("prescription", Id(prescription)), ("labRequest", Id(order)), ("labReport", Id(order)), ("patientSummary", patient) })
        {
            var page = await doctor.Client.GetAsync($"/api/print/{kind}/{id}", Ct).OkAsync();
            page["kind"]!.GetValue<string>().ShouldBe(kind);
            page["pad"]!["elements"]!.AsArray().Count.ShouldBeGreaterThan(0);
            page["tokens"]!["patientName"]!.GetValue<string>().ShouldNotBeNullOrEmpty();
        }

        // The portal: nothing before consent; then only what was released, and never the private notes.
        await desk.Client.PostAsJsonAsync($"/api/patients/{patient}/portal", new { login = "p" + Tag() }, Ct).FailAsync(HttpStatusCode.UnprocessableEntity, ErrorCodes.BusinessRuleViolation);
        await desk.Client.PostAsJsonAsync($"/api/patients/{patient}/consents", new { type = "portalAccess", givenBy = "The patient" }, Ct).OkAsync();
        using var portal = await PortalAsync(desk.Client, patient);
        (await portal.GetAsync("/api/portal/overview", Ct).OkAsync())["records"]!.AsArray().ShouldBeEmpty();
        await portal.GetAsync($"/api/portal/records/consultation/{Id(signed)}", Ct).FailAsync(HttpStatusCode.NotFound, ErrorCodes.NotFound);
        await doctor.Client.PostAsync($"/api/encounters/{Id(signed)}/release", null, Ct).OkAsync();
        await doctor.Client.PostAsync($"/api/prescriptions/{Id(prescription)}/release", null, Ct).OkAsync();
        await doctor.Client.PostAsync($"{path}/release", null, Ct).OkAsync();
        (await portal.GetAsync("/api/portal/overview", Ct).OkAsync())["records"]!.AsArray().Select(r => r!["kind"]!.GetValue<string>()).Order().ShouldBe(["consultation", "labReport", "prescription"]);
        var copy = await portal.GetAsync($"/api/portal/records/consultation/{Id(signed)}", Ct).OkAsync();
        copy.ToJsonString().ShouldContain("Acute bronchitis");
        copy.ToJsonString().ShouldNotContain("anxious about work");

        // Withdrawing consent ends the patient's session at once.
        var consent = (await desk.Client.GetAsync($"/api/patients/{patient}/consents", Ct).OkAsync())[0]!;
        await desk.Client.PostAsJsonAsync($"/api/patients/{patient}/consents/{Id(consent)}/withdraw", new { reason = "Asked by phone" }, Ct).OkAsync();
        (await portal.GetAsync("/api/portal/overview", Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);

        // Who opened the record is on record.
        using var admin = await factory.AdminClientAsync();
        (await admin.GetAsync($"/api/record-accesses?endRow=100&patientId={patient}", Ct).OkAsync())["data"]!.AsArray().Count.ShouldBeGreaterThan(3);
        (await doctor.Client.GetAsync($"/api/patients/{patient}/timeline", Ct).OkAsync()).AsArray().Count.ShouldBeGreaterThan(3);
    }

    /// <summary>A patient signed in to the portal, their one-time password changed.</summary>
    internal static async Task<HttpClient> PortalAsync(ApiFactory factory, HttpClient desk, int patient)
    {
        var login = "p" + Tag();
        var issued = await desk.PostAsJsonAsync($"/api/patients/{patient}/portal", new { login }, Ct).OkAsync();
        var portal = factory.NewClient();
        (await portal.PostAsJsonAsync("/api/portal/login", new { login, password = issued["oneTimePassword"]!.GetValue<string>() }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        // Until the first password is changed, the records stay shut.
        (await portal.GetAsync("/api/portal/overview", Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await portal.PostAsJsonAsync("/api/portal/change-password", new { currentPassword = issued["oneTimePassword"]!.GetValue<string>(), newPassword = "Harbour-7391" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await portal.PostAsJsonAsync("/api/portal/login", new { login, password = "Harbour-7391" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        return portal;
    }

    private Task<HttpClient> PortalAsync(HttpClient desk, int patient) => PortalAsync(factory, desk, patient);

    [Fact]
    public async Task The_patient_portal_gives_a_guesser_one_answer_whatever_they_try()
    {
        var desk = await factory.StaffAsync("Receptionist");
        var patient = Id(await PatientAsync(desk.Client));
        await desk.Client.PostAsJsonAsync($"/api/patients/{patient}/consents", new { type = "portalAccess", givenBy = "The patient" }, Ct).OkAsync();
        var login = "p" + Tag();
        async Task<string> IssueAsync() => (await desk.Client.PostAsJsonAsync($"/api/patients/{patient}/portal", new { login }, Ct).OkAsync())["oneTimePassword"]!.GetValue<string>();
        var password = await IssueAsync();

        using var visitor = factory.NewClient();
        async Task<string> RefusedAsync(string name, string with)
        {
            using var answer = await visitor.PostAsJsonAsync("/api/portal/login", new { login = name, password = with }, Ct);
            answer.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
            answer.Headers.Contains("Set-Cookie").ShouldBeFalse();
            var said = (await answer.EnvelopeAsync())!;
            said["errors"]!["code"]!.GetValue<string>().ShouldBe(ErrorCodes.InvalidCredentials);
            said["errors"]!["meta"]?.AsObject().ShouldBeEmpty();
            return said["message"]!.GetValue<string>();
        }

        var wrong = await RefusedAsync(login, "Not-The-Password-1");
        for (var attempt = 1; attempt < 5; attempt++)
        {
            (await RefusedAsync(login, "Not-The-Password-1")).ShouldBe(wrong);
        }

        // Locked now: the right password sounds like a wrong one, and like the name of nobody here.
        (await RefusedAsync(login, password)).ShouldBe(wrong);
        (await RefusedAsync(login, "Not-The-Password-2")).ShouldBe(wrong);
        (await RefusedAsync("p" + Tag(), "Not-The-Password-1")).ShouldBe(wrong);

        // The clinic gives them a new password, which opens it again at once.
        var renewed = await IssueAsync();
        (await visitor.PostAsJsonAsync("/api/portal/login", new { login, password = renewed }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task A_signed_consultation_changes_by_amendment_only()
    {
        var (doctor, _, encounter) = await VisitAsync();
        var signed = await SignedAsync(doctor.Client, encounter);

        (await doctor.Client.PutAsJsonAsync($"/api/encounters/{Id(signed)}", Notes(signed, "Something else"), Ct)).StatusCode.ShouldNotBe(HttpStatusCode.OK);
        (await doctor.Client.PostAsJsonAsync($"/api/encounters/{Id(signed)}/cancel", new { reason = "No" }, Ct)).StatusCode.ShouldNotBe(HttpStatusCode.OK);

        // Another doctor neither writes nor amends it.
        var other = await factory.StaffAsync("Doctor");
        (await other.Client.PostAsJsonAsync($"/api/encounters/{Id(signed)}/amend", new { section = "assessment", text = "Mine now", reason = "Because" }, Ct)).StatusCode.ShouldNotBe(HttpStatusCode.OK);

        var amended = await doctor.Client.PostAsJsonAsync($"/api/encounters/{Id(signed)}/amend", new { section = "assessment", text = "Acute viral bronchitis", reason = "Swab came back" }, Ct).OkAsync();
        amended["status"]!.GetValue<string>().ShouldBe("amended");
        amended["isIntact"]!.GetValue<bool>().ShouldBeTrue();
        var amendment = amended["amendments"]![0]!;
        amendment["before"]!.GetValue<string>().ShouldBe("Acute bronchitis");
        amendment["after"]!.GetValue<string>().ShouldBe("Acute viral bronchitis");
        amendment["reason"]!.GetValue<string>().ShouldBe("Swab came back");
    }

    [Fact]
    public async Task The_database_itself_keeps_signed_records_and_logs_as_they_are()
    {
        var (doctor, patient, encounter) = await VisitAsync();
        var draft = await doctor.Client.PostAsJsonAsync("/api/prescriptions", new { patientId = patient, items = new[] { Medicine("Paracetamol") } }, Ct).OkAsync();
        await doctor.Client.PostAsJsonAsync($"/api/prescriptions/{Id(draft)}/sign", new { }, Ct).OkAsync();
        var id = Id(await SignedAsync(doctor.Client, encounter));
        await doctor.Client.PostAsJsonAsync($"/api/encounters/{id}/amend", new { section = "advice", text = "Rest", reason = "Clearer" }, Ct).OkAsync();

        foreach (var sql in new[]
                 {
                     $"UPDATE \"Encounters\" SET \"Assessment\" = 'Rewritten' WHERE \"Id\" = {id}",
                     $"UPDATE \"Encounters\" SET \"Status\" = 1 WHERE \"Id\" = {id}",
                     $"DELETE FROM \"Encounters\" WHERE \"Id\" = {id}",
                     $"UPDATE \"EncounterDiagnoses\" SET \"Name\" = 'Other' WHERE \"EncounterId\" = {id}",
                     $"DELETE FROM \"EncounterAmendments\" WHERE \"EncounterId\" = {id}",
                     $"UPDATE \"PrescriptionItems\" SET \"Dose\" = '10' WHERE \"PrescriptionId\" = {Id(draft)}",
                     "UPDATE \"AuditLogs\" SET \"Action\" = 'Nothing'",
                     "DELETE FROM \"RecordAccesses\"",
                 })
        {
            await using var connection = new NpgsqlConnection(factory.ConnectionString);
            await connection.OpenAsync(Ct);
            await using var command = new NpgsqlCommand(sql, connection);
            (await Should.ThrowAsync<PostgresException>(() => command.ExecuteNonQueryAsync(Ct))).SqlState.ShouldBe(PostgresErrorCodes.RestrictViolation, sql);
        }
    }

    [Fact]
    public async Task Two_people_saving_the_same_draft_do_not_overwrite_each_other()
    {
        var (doctor, _, encounter) = await VisitAsync();
        await doctor.Client.PutAsJsonAsync($"/api/encounters/{Id(encounter)}", Notes(encounter), Ct).OkAsync();
        await doctor.Client.PutAsJsonAsync($"/api/encounters/{Id(encounter)}", Notes(encounter, "Older page"), Ct).FailAsync(HttpStatusCode.Conflict, ErrorCodes.ConcurrencyConflict);
    }
}
