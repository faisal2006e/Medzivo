using System.Globalization;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Catalogs;
using MediCore.Application.Features.LetterPads;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Features.Printing;

public sealed record PrintTableDto(IReadOnlyList<string> Columns, IReadOnlyList<IReadOnlyList<string?>> Rows);

/// <summary>A block of the page: a heading over words, or over a table.</summary>
public sealed record PrintSectionDto(string? Heading, string? Text = null, PrintTableDto? Table = null);

/// <summary>A medicine as an Rx list says it: what it is, then how it is taken, in one language or two.</summary>
public sealed record PrintMedicineDto(string? Form, string Name, string? Generic, string? Strength, string? Dose, string? Taken, string? Urdu);

public sealed record PrintPairDto(string English, string? Urdu);

/// <summary>A prescription set out in two columns, for pads that ask for it: findings on the left, medicines on the right.</summary>
public sealed record PrintRxDto(
    IReadOnlyList<string> Diagnoses, IReadOnlyList<string> Vitals, string? Examination,
    IReadOnlyList<PrintMedicineDto> Medicines, IReadOnlyList<PrintPairDto> Advice, PrintPairDto? FollowUp);

/// <summary>
/// Everything a printed page says (spec §12), in one shape for every kind of document, so that one
/// renderer puts any of them on any letter pad. Tokens are the names in <see cref="PadFields"/>.
/// </summary>
public sealed record PrintDocumentDto(
    string Kind,
    string Title,
    /// <summary>Said across the page when the document is not finished: a draft, a cancelled order.</summary>
    string? Watermark,
    LetterPadDto Pad,
    IReadOnlyDictionary<string, string?> Tokens,
    string? LogoPath,
    string? SignatureUrl,
    IReadOnlyList<PrintSectionDto> Sections,
    PrintRxDto? Rx = null);

/// <summary>Gathers what a document prints. Each print is noted in the record-access log.</summary>
public sealed class PrintService(
    IAppDbContext db,
    ISettingsService settings,
    IFileLinks links,
    ICurrentUser user,
    ICurrentPermissions permissions,
    IBusinessClock clock,
    LetterPadService pads,
    RecordKeeper records)
{
    public async Task<PrintDocumentDto> ConsultationAsync(int id, bool patientCopy = false, CancellationToken cancellationToken = default)
    {
        var e = await db.Encounters.AsNoTracking().Include(x => x.Diagnoses).Include(x => x.Amendments).AsSplitQuery().SingleOrDefaultAsync(x => x.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Consultation", id);
        var sections = new List<PrintSectionDto>();
        Add(sections, "Chief complaint", e.ChiefComplaint);
        Add(sections, "Symptoms", e.Symptoms);
        Add(sections, "History of present illness", e.HistoryOfPresentIllness);
        Add(sections, "Past history", e.PastHistory);
        var vitals = await db.VitalSets.AsNoTracking().Where(v => v.EncounterId == id && v.VoidedAt == null).OrderByDescending(v => v.MeasuredAt).FirstOrDefaultAsync(cancellationToken);
        Add(sections, "Vital signs", vitals is null ? null : Vitals(vitals));
        Add(sections, "Examination", e.Examination);
        Add(sections, "Findings", e.Findings);
        if (e.TemplateId is { } templateId && e.TemplateValues is { } json)
        {
            var fields = await db.ClinicalTemplates.IgnoreQueryFilters(QueryFilters.Deleted).Where(t => t.Id == templateId).Select(t => t.Fields).SingleAsync(cancellationToken);
            var values = TemplateFields.ParseValues(json);
            foreach (var section in TemplateFields.Parse(fields))
            {
                Add(sections, section.Title, Lines(section.Fields.Where(f => !string.IsNullOrWhiteSpace(values.GetValueOrDefault(f.Key))).Select(f => $"{f.Label}: {values[f.Key]}{(f.Unit is null ? "" : " " + f.Unit)}")));
            }
        }

        Add(sections, "Diagnosis", Lines(e.Diagnoses.OrderByDescending(d => d.IsPrimary).ThenBy(d => d.Id).Select(Diagnosis)));
        Add(sections, "Assessment", e.Assessment);
        Add(sections, "Treatment plan", e.TreatmentPlan);
        Add(sections, "Advice", e.Advice);
        Add(sections, "Follow-up", e.FollowUpOn is { } due ? $"Please come back on {Day(due)}." : null);
        Add(sections, "Amendments", Lines(e.Amendments.OrderBy(a => a.Id).Select(a => $"{Day(DateOnly.FromDateTime(a.At))}, {a.UserName}: {Section(a.Section)} corrected. {a.Reason}")));
        return await BuildAsync(
            "consultation", "Consultation summary", e.IsSigned ? null : e.Status == EncounterStatus.Cancelled ? "CANCELLED" : "DRAFT",
            e.PatientId, e.DoctorId, e.BranchId, e.Number, e.VisitDate, e.SignedAt, id, sections, patientCopy, cancellationToken);
    }

    public async Task<PrintDocumentDto> PrescriptionAsync(int id, bool patientCopy = false, CancellationToken cancellationToken = default)
    {
        var p = await db.Prescriptions.AsNoTracking().Include(x => x.Items).SingleOrDefaultAsync(x => x.Id == id, cancellationToken) ?? throw NotFoundException.For("Prescription", id);
        var sections = new List<PrintSectionDto>();
        if (p.EncounterId is { } encounterId)
        {
            var diagnoses = await db.Encounters.AsNoTracking().Where(e => e.Id == encounterId).SelectMany(e => e.Diagnoses).OrderByDescending(d => d.IsPrimary).ThenBy(d => d.Id).Select(d => d.Name).ToListAsync(cancellationToken);
            Add(sections, "Diagnosis", diagnoses.Count > 0 ? string.Join("; ", diagnoses) : null);
        }

        sections.Add(new PrintSectionDto("Rx", Table: new PrintTableDto(
            ["#", "Medicine", "Dose", "Frequency", "Duration", "Instructions"],
            p.Items.OrderBy(i => i.Position).Select(i => (IReadOnlyList<string?>)
            [
                i.Position.ToString(CultureInfo.InvariantCulture),
                Join(" ", i.MedicineName, i.Strength, i.Form) + (i.GenericName is null ? "" : $"\n({i.GenericName})"),
                Join(", ", i.Dose, i.Route),
                i.Frequency,
                Join(", ", i.Duration, i.Quantity is null ? null : "Qty " + i.Quantity),
                Join("\n", Join(". ", Meal(i.Meal), i.Instructions), i.InstructionsUrdu),
            ]).ToList())));
        var advice = Advice(p);
        Add(sections, "Notes", p.NotesUrdu is null ? p.Notes : Lines(advice.Select(a => Join("\n", a.English, a.Urdu))));
        var signed = p.Status is PrescriptionStatus.Signed or PrescriptionStatus.Dispensed;
        var page = await BuildAsync("prescription", "Prescription", signed ? null : p.Status == PrescriptionStatus.Cancelled ? "CANCELLED" : "NOT SIGNED", p.PatientId, p.DoctorId, p.BranchId, p.Number, p.IssuedOn, signed ? p.SignedAt : null, id, sections, patientCopy, cancellationToken);
        return page.Pad.Body.Layout == "columns" ? page with { Rx = await RxAsync(p, advice, patientCopy, cancellationToken) } : page;
    }

    private async Task<PrintRxDto> RxAsync(Prescription p, IReadOnlyList<PrintPairDto> advice, bool patientCopy, CancellationToken cancellationToken)
    {
        var visit = p.EncounterId is { } id ? await db.Encounters.AsNoTracking().Include(e => e.Diagnoses).SingleAsync(e => e.Id == id, cancellationToken) : null;
        // The findings are the consultation's: read by those who may read it, and by the patient once it is released.
        var findings = visit is not null && (patientCopy ? visit.ReleasedAt is not null : (await permissions.GetAsync(cancellationToken)).Has(P.Clinical.View));
        var vitals = !findings ? null : await db.VitalSets.AsNoTracking().Where(v => v.EncounterId == p.EncounterId && v.VoidedAt == null).OrderByDescending(v => v.MeasuredAt).FirstOrDefaultAsync(cancellationToken);
        return new PrintRxDto(
            visit?.Diagnoses.OrderByDescending(d => d.IsPrimary).ThenBy(d => d.Id).Select(d => d.Name + (d.IsConfirmed ? "" : " (provisional)")).ToList() ?? [],
            vitals is null ? [] : VitalLines(vitals),
            findings ? visit!.Examination : null,
            p.Items.OrderBy(i => i.Position).Select(i => new PrintMedicineDto(
                i.Form, i.MedicineName, i.GenericName, i.Strength, i.Dose,
                Join(" \u2014 ", Join(", ", string.Equals(i.Route, "Oral", StringComparison.OrdinalIgnoreCase) ? null : i.Route, i.Frequency, Meal(i.Meal)?.ToLowerInvariant()), i.Duration, i.Instructions, i.Quantity is null ? null : "Qty " + i.Quantity) is { Length: > 0 } taken ? taken : null,
                i.InstructionsUrdu)).ToList(),
            advice,
            visit?.FollowUpOn is { } due ? ComeBack(p.IssuedOn, due) : null);
    }

    private static List<PrintPairDto> Advice(Prescription p)
    {
        var urdu = p.NotesUrdu?.Split('\n') ?? [];
        return (p.Notes ?? "").ReplaceLineEndings("\n").Split('\n')
            .Select((line, i) => new PrintPairDto(line.Trim(), urdu.ElementAtOrDefault(i) is { Length: > 0 } said ? said : null))
            .Where(a => a.English.Length > 0).ToList();
    }

    private static readonly string[] UrduMonths = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];

    /// <summary>"After 3 months (27 Mar 2027)", counted in the largest unit that comes out whole.</summary>
    public static PrintPairDto ComeBack(DateOnly from, DateOnly due)
    {
        var days = due.DayNumber - from.DayNumber;
        var months = ((due.Year - from.Year) * 12) + due.Month - from.Month;
        var (count, unit, urdu) = months > 0 && from.AddMonths(months) == due ? (months, "month", "ماہ") : days % 7 == 0 ? (days / 7, "week", "ہفتے") : (days, "day", "دن");
        var date = $"{UrduDigits(due.Day)} {UrduMonths[due.Month - 1]} {UrduDigits(due.Year)}";
        return days <= 0
            ? new PrintPairDto(Day(due), date)
            : new PrintPairDto($"After {count} {unit}{(count == 1 ? "" : "s")} ({Day(due)})", $"{UrduDigits(count)} {(count == 1 && unit == "week" ? "ہفتہ" : urdu)} بعد ({date})");
    }

    private static string UrduDigits(int number) => string.Concat(number.ToString(CultureInfo.InvariantCulture).Select(c => (char)('\u06F0' + (c - '0'))));

    public async Task<PrintDocumentDto> LabRequestAsync(int id, CancellationToken cancellationToken = default)
    {
        var o = await LabAsync(id, cancellationToken);
        var samples = await db.LabTests.IgnoreQueryFilters(QueryFilters.Deleted).Where(t => o.Items.Select(i => i.LabTestId).Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.Sample, cancellationToken);
        var sections = new List<PrintSectionDto>();
        Add(sections, "Laboratory", o.Laboratory);
        Add(sections, "Priority", o.IsUrgent ? "URGENT" : null);
        sections.Add(new PrintSectionDto("Tests requested", Table: new PrintTableDto(["Code", "Test", "Sample"], o.Items.OrderBy(i => i.Id).Select(i => (IReadOnlyList<string?>)[i.TestCode, i.TestName, samples.GetValueOrDefault(i.LabTestId)]).ToList())));
        Add(sections, "Clinical notes", o.Notes);
        return await BuildAsync("labRequest", "Laboratory request", o.Status == LabOrderStatus.Cancelled ? "CANCELLED" : null, o.PatientId, o.DoctorId, o.BranchId, o.Number, DateOnly.FromDateTime(o.RequestedAt), null, id, sections, false, cancellationToken);
    }

    public async Task<PrintDocumentDto> LabReportAsync(int id, bool patientCopy = false, CancellationToken cancellationToken = default)
    {
        var o = await LabAsync(id, cancellationToken);
        var verified = o.Status is LabOrderStatus.Verified or LabOrderStatus.Released;
        var sections = new List<PrintSectionDto>
        {
            new("Results", Table: new PrintTableDto(
                ["Test", "Result", "", "Unit", "Reference range"],
                o.Items.OrderBy(i => i.Id).Select(i => (IReadOnlyList<string?>)
                [
                    i.TestName + (i.ResultNotes is null ? "" : "\n" + i.ResultNotes), i.Result ?? "Pending", i.Flag switch { "low" => "Low", "high" => "High", _ => null }, i.Unit, i.RangeText ?? Range(i),
                ]).ToList())),
        };
        Add(sections, "Sample", Join(", ", o.SampleInfo, o.CollectedAt is { } at ? "collected " + Day(await clock.ToBusinessDateAsync(at, cancellationToken)) : null));
        var verifier = await db.Users.IgnoreQueryFilters(QueryFilters.Deleted).Where(u => u.Id == o.VerifiedBy).Select(u => u.FullName).SingleOrDefaultAsync(cancellationToken);
        Add(sections, "Verified by", verified ? verifier : null);
        return await BuildAsync("labReport", "Laboratory report", verified ? null : "NOT VERIFIED", o.PatientId, o.DoctorId, o.BranchId, o.Number, DateOnly.FromDateTime(o.VerifiedAt ?? o.RequestedAt), null, id, sections, patientCopy, cancellationToken);
    }

    public async Task<PrintDocumentDto> PatientSummaryAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var can = await permissions.GetAsync(cancellationToken);
        var sections = new List<PrintSectionDto>();
        var allergies = await db.Allergies.AsNoTracking().Where(a => a.PatientId == patientId && a.IsActive).OrderByDescending(a => a.Severity).ToListAsync(cancellationToken);
        Add(sections, "Allergies", allergies.Count == 0 ? "None recorded." : Lines(allergies.Select(a => $"{a.Substance} ({a.Severity.ToString().ToLowerInvariant()}){(a.Reaction is null ? "" : ": " + a.Reaction)}")));
        var conditions = await db.PatientConditions.AsNoTracking().Where(c => c.PatientId == patientId).OrderBy(c => c.ResolvedOn != null).ToListAsync(cancellationToken);
        Add(sections, "Conditions", Lines(conditions.Select(c => c.Name + (c.OnsetOn is { } on ? $", since {Day(on)}" : "") + (c.ResolvedOn is { } off ? $", resolved {Day(off)}" : ""))));
        var history = await db.HistoryEntries.AsNoTracking().Where(h => h.PatientId == patientId).OrderBy(h => h.Kind).ThenBy(h => h.OccurredOn).ToListAsync(cancellationToken);
        foreach (var kind in history.GroupBy(h => h.Kind))
        {
            Add(sections, kind.Key + " history", Lines(kind.Select(h => Join(", ", h.Title, h.Relation, h.OccurredOn is { } on ? Day(on) : null) + (h.Details is null ? "" : ": " + h.Details))));
        }

        if (can.Has(P.Prescription.View))
        {
            var since = DateOnly.FromDateTime(records.Now.AddDays(-90));
            var medicines = await (from p in db.Prescriptions.AsNoTracking()
                                   where p.PatientId == patientId && p.IssuedOn >= since && (p.Status == PrescriptionStatus.Signed || p.Status == PrescriptionStatus.Dispensed)
                                   from i in p.Items
                                   orderby p.IssuedOn descending, i.Position
                                   select new { p.IssuedOn, i.MedicineName, i.Strength, i.Dose, i.Frequency, i.Duration }).Take(40).ToListAsync(cancellationToken);
            Add(sections, "Medicines prescribed in the last 90 days", Lines(medicines.Select(m => $"{Day(m.IssuedOn)}: {Join(", ", Join(" ", m.MedicineName, m.Strength), m.Dose, m.Frequency, m.Duration)}")));
        }

        var visits = await db.Encounters.AsNoTracking().Include(e => e.Diagnoses).Include(e => e.Doctor)
            .Where(e => e.PatientId == patientId && (e.Status == EncounterStatus.Signed || e.Status == EncounterStatus.Amended)).OrderByDescending(e => e.VisitDate).Take(10).ToListAsync(cancellationToken);
        Add(sections, "Recent consultations", Lines(visits.Select(e => $"{Day(e.VisitDate)}, {e.Doctor.DisplayName}: {Join("; ", [e.ChiefComplaint, .. e.Diagnoses.Select(d => d.Name)])}")));
        var mine = await records.MyDoctorAsync(cancellationToken);
        var branchId = await db.Branches.Where(b => b.IsDefault).Select(b => b.Id).SingleAsync(cancellationToken);
        return await BuildAsync("patientSummary", "Patient summary", null, patientId, mine?.Id, branchId, null, await clock.TodayAsync(cancellationToken), null, null, sections, false, cancellationToken);
    }

    public async Task<PrintDocumentDto> LetterAsync(int id, CancellationToken cancellationToken = default)
    {
        var l = await db.ClinicalLetters.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, cancellationToken) ?? throw NotFoundException.For("Letter", id);
        IReadOnlyList<PrintSectionDto> sections = [new("To", l.Recipient), new(l.Subject, l.Body)];
        return await BuildAsync("letter", l.Kind == LetterKind.Referral ? "Referral letter" : "Letter", l.WithdrawnAt is null ? null : "WITHDRAWN", l.PatientId, l.DoctorId, l.BranchId, null, l.WrittenOn, l.WithdrawnAt is null ? l.CreatedAt : null, id, sections, false, cancellationToken);
    }

    public async Task<PrintDocumentDto> FollowUpAsync(int id, bool patientCopy = false, CancellationToken cancellationToken = default)
    {
        var f = await db.FollowUps.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, cancellationToken) ?? throw NotFoundException.For("Follow-up", id);
        var sections = new List<PrintSectionDto> { new("Please come back on", Day(f.DueOn)) };
        Add(sections, "Goals", f.Goals);
        Add(sections, "Instructions", f.Instructions);
        return await BuildAsync("followUp", "Follow-up instructions", f.Status == FollowUpStatus.Cancelled ? "CANCELLED" : null, f.PatientId, f.DoctorId, f.BranchId, null, DateOnly.FromDateTime(f.CreatedAt), null, id, sections, patientCopy, cancellationToken);
    }

    private async Task<LabOrder> LabAsync(int id, CancellationToken cancellationToken) =>
        await db.LabOrders.AsNoTracking().Include(o => o.Items).SingleOrDefaultAsync(o => o.Id == id, cancellationToken) ?? throw NotFoundException.For("Laboratory order", id);

    private async Task<PrintDocumentDto> BuildAsync(
        string kind, string title, string? watermark, int patientId, int? doctorId, int branchId, string? number, DateOnly date, DateTime? signedAt, int? recordId,
        IReadOnlyList<PrintSectionDto> sections, bool patientCopy, CancellationToken cancellationToken)
    {
        var patient = await db.Patients.AsNoTracking().SingleAsync(p => p.Id == patientId, cancellationToken);
        var doctor = await db.Doctors.AsNoTracking().SingleOrDefaultAsync(d => d.Id == doctorId, cancellationToken);
        var branch = await db.Branches.AsNoTracking().IgnoreQueryFilters(QueryFilters.Deleted).SingleAsync(b => b.Id == branchId, cancellationToken);
        var business = await settings.GetAsync<BusinessSettings>(cancellationToken);
        var today = await clock.TodayAsync(cancellationToken);
        records.Note(patientId, patientCopy ? AccessActions.PortalViewed : AccessActions.Printed, title, recordId, branchId);
        await db.SaveChangesAsync(cancellationToken);

        var tokens = new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["clinicName"] = business.Name,
            ["clinicAddress"] = business.Address,
            ["clinicPhone"] = business.Phone,
            ["clinicEmail"] = business.Email,
            ["branchName"] = branch.Name,
            ["branchAddress"] = branch.Address ?? business.Address,
            ["branchPhone"] = branch.Phone ?? business.Phone,
            ["doctorName"] = doctor?.DisplayName,
            ["doctorSpeciality"] = doctor?.Speciality,
            ["doctorQualifications"] = doctor?.Qualifications,
            ["doctorRegistration"] = doctor?.RegistrationNumber,
            ["doctorPhone"] = doctor?.Phone,
            ["doctorEmail"] = doctor?.Email,
            ["patientName"] = patient.FullName,
            ["patientCode"] = patient.Code,
            ["patientAge"] = Join(", ", Age(patient.DateOfBirth, today), patient.Gender == Gender.Unknown ? null : patient.Gender.ToString()),
            ["patientGender"] = patient.Gender == Gender.Unknown ? null : patient.Gender.ToString(),
            ["patientPhone"] = patient.Phone,
            ["patientAddress"] = Join(", ", patient.Address, patient.City),
            ["documentTitle"] = title,
            ["documentNumber"] = number,
            ["date"] = Day(date),
            ["signedAt"] = signedAt is { } at ? Day(await clock.ToBusinessDateAsync(at, cancellationToken)) : null,
        };

        // A signature is drawn only on what its doctor has signed.
        var signature = signedAt is not null && doctor is { SignaturePath: not null }
            ? links.Url(new FileLink(LinkedFile.Signature, doctor.Id, user.UserId, patientCopy ? patientId : null, records.Now.AddMinutes(5)))
            : null;
        return new PrintDocumentDto(kind, title, watermark, await pads.ForDoctorAsync(doctorId, cancellationToken), tokens, business.LogoPath, signature, sections);
    }

    /* ── Words ────────────────────────────────────────────────────────────── */

    private static void Add(List<PrintSectionDto> sections, string heading, string? text)
    {
        if (!string.IsNullOrWhiteSpace(text))
        {
            sections.Add(new PrintSectionDto(heading, text));
        }
    }

    private static string Day(DateOnly date) => date.ToString("d MMM yyyy", CultureInfo.InvariantCulture);

    private static string Join(string separator, params string?[] parts) => string.Join(separator, parts.Where(p => !string.IsNullOrWhiteSpace(p)));

    private static string? Lines(IEnumerable<string> lines) => string.Join("\n", lines) is { Length: > 0 } text ? text : null;

    private static string Diagnosis(EncounterDiagnosis d) => Join(" ", d.Name, d.Code is null ? null : $"({d.Code})", d.IsConfirmed ? null : "- provisional") + (d.Notes is null ? "" : ": " + d.Notes);

    private static string Section(string key) => string.Concat(key.Select((c, i) => i == 0 ? char.ToUpperInvariant(c).ToString() : char.IsUpper(c) ? " " + char.ToLowerInvariant(c) : c.ToString()));

    private static string? Meal(MealTiming meal) => meal switch
    {
        MealTiming.BeforeMeal => "Before meals",
        MealTiming.WithMeal => "With meals",
        MealTiming.AfterMeal => "After meals",
        MealTiming.EmptyStomach => "On an empty stomach",
        _ => null,
    };

    private static string? Range(LabOrderItem i) => (i.RangeLow, i.RangeHigh) switch
    {
        ({ } low, { } high) => FormattableString.Invariant($"{low:0.###} - {high:0.###}"),
        ({ } low, null) => FormattableString.Invariant($"{low:0.###} or more"),
        (null, { } high) => FormattableString.Invariant($"up to {high:0.###}"),
        _ => null,
    };

    private static List<string> VitalLines(VitalSet v) => new[]
    {
        v.Pulse is null ? null : $"Pulse: {v.Pulse} bpm",
        v.Systolic is null ? null : $"BP: {v.Systolic}/{v.Diastolic} mmHg",
        v.TemperatureC is null ? null : FormattableString.Invariant($"Temp: {v.TemperatureC:0.0} °C"),
        v.RespiratoryRate is null ? null : $"Resp: {v.RespiratoryRate}/min",
        v.Spo2 is null ? null : $"SpO2: {v.Spo2}%",
        v.WeightKg is null ? null : FormattableString.Invariant($"Weight: {v.WeightKg:0.0} kg"),
        v.HeightCm is null ? null : FormattableString.Invariant($"Height: {v.HeightCm:0.0} cm"),
        v.Bmi is null ? null : FormattableString.Invariant($"BMI: {v.Bmi:0.0}"),
        v.GlucoseMgDl is null ? null : FormattableString.Invariant($"Glucose: {v.GlucoseMgDl:0.#} mg/dL"),
    }.OfType<string>().ToList();

    private static string Vitals(VitalSet v) => Join(
        ", ",
        v.Systolic is null ? null : $"BP {v.Systolic}/{v.Diastolic} mmHg",
        v.Pulse is null ? null : $"pulse {v.Pulse}/min",
        v.TemperatureC is null ? null : FormattableString.Invariant($"temperature {v.TemperatureC:0.0} °C"),
        v.RespiratoryRate is null ? null : $"respiration {v.RespiratoryRate}/min",
        v.Spo2 is null ? null : $"SpO2 {v.Spo2}%",
        v.WeightKg is null ? null : FormattableString.Invariant($"weight {v.WeightKg:0.0} kg"),
        v.HeightCm is null ? null : FormattableString.Invariant($"height {v.HeightCm:0.0} cm"),
        v.Bmi is null ? null : FormattableString.Invariant($"BMI {v.Bmi:0.0}"),
        v.GlucoseMgDl is null ? null : FormattableString.Invariant($"glucose {v.GlucoseMgDl:0.#} mg/dL"));

    /// <summary>Years; for a small child, months or days, which is how a dose is judged.</summary>
    public static string? Age(DateOnly? born, DateOnly today)
    {
        if (born is not { } b || b > today)
        {
            return null;
        }

        var months = ((today.Year - b.Year) * 12) + today.Month - b.Month - (today.Day < b.Day ? 1 : 0);
        return months >= 24 ? $"{months / 12} years" : months >= 1 ? $"{months} month{(months == 1 ? "" : "s")}" : $"{today.DayNumber - b.DayNumber} days";
    }
}
