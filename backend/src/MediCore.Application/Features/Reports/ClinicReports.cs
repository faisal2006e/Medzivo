using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Printing;
using MediCore.Domain.Clinical;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;
using T = MediCore.Application.Common.Reports.ReportColumnTypes;
using V = MediCore.Application.Common.Reports.ReportVocabularies;

namespace MediCore.Application.Features.Reports;

/* ── Patients ────────────────────────────────────────────────────────────── */

public sealed class PatientRegisterReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "patient-register", Name = "New patients", Category = ReportCategories.Patients, Icon = "UserPlus",
        Description = "Every patient registered between two dates, with how to reach them.",
        Permissions = [P.Report.Patients], Parameters = [Ask.Dates(), Ask.Branch], Keywords = ["registration", "register"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var (from, to) = (run.FromUtc(), run.ToUtcExclusive());
        var query = Db.Patients.AsNoTracking().Where(p => p.CreatedAt >= from && p.CreatedAt < to);
        if (run.BranchId is { } branch) query = query.Where(p => p.BranchId == branch);
        var total = await query.CountAsync(cancellationToken);
        var rows = await query.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id).Take(run.MaxRows + 1)
            .Select(p => new { p.CreatedAt, p.Code, p.FullName, p.Gender, p.DateOfBirth, p.Phone, p.City, Branch = Db.Branches.Where(b => b.Id == p.BranchId).Select(b => b.Name).FirstOrDefault() })
            .ToListAsync(cancellationToken);
        return new ReportData
        {
            Columns =
            [
                new("registeredAt", "Registered", T.DateTime), new("code", "Record no.", T.Code), new("name", "Patient"), new("gender", "Gender", T.Status, Vocabulary: V.Gender),
                new("age", "Age"), new("phone", "Phone"), new("city", "City"), new("branch", "Branch"),
            ],
            Rows = rows.Select(p => Row(("registeredAt", p.CreatedAt), ("code", p.Code), ("name", p.FullName), ("gender", Camel(p.Gender)), ("age", PrintService.Age(p.DateOfBirth, run.Today)), ("phone", p.Phone), ("city", p.City), ("branch", p.Branch))).ToList(),
            TotalRows = total,
            Summary = [Count("patients", "New patients", total)],
        };
    }
}

public sealed class PatientDemographicsReport(IAppDbContext db) : SqlReport(db)
{
    private static readonly (string Label, int From, int To)[] Bands = [("Under 1", 0, 0), ("1 to 4", 1, 4), ("5 to 14", 5, 14), ("15 to 24", 15, 24), ("25 to 44", 25, 44), ("45 to 64", 45, 64), ("65 and over", 65, 200)];

    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "patient-demographics", Name = "Patients by age and gender", Category = ReportCategories.Patients, Icon = "Users",
        Description = "How many active patients the clinic has in each age band.",
        Permissions = [P.Report.Patients], Parameters = [Ask.Branch], Keywords = ["age", "gender", "demographics"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var query = Db.Patients.AsNoTracking().Where(p => p.IsActive);
        if (run.BranchId is { } branch) query = query.Where(p => p.BranchId == branch);
        var people = await query.GroupBy(p => new { p.DateOfBirth, p.Gender }).Select(g => new { g.Key.DateOfBirth, g.Key.Gender, Count = g.Count() }).ToListAsync(cancellationToken);
        var aged = people.Select(p => (Age: p.DateOfBirth is { } born ? Years(born, run.Today) : (int?)null, p.Gender, p.Count)).ToList();
        var rows = Bands.Select(band => Line(band.Label, aged.Where(p => p.Age >= band.From && p.Age <= band.To).ToList()))
            .Append(Line("Not recorded", aged.Where(p => p.Age is null).ToList())).ToList();
        var total = people.Sum(p => p.Count);
        return Whole(
            run,
            [new("band", "Age"), new("male", "Male", T.Number, Total: true), new("female", "Female", T.Number, Total: true), new("other", "Other or not recorded", T.Number, Total: true), new("total", "Patients", T.Number, Total: true)],
            rows,
            [Count("patients", "Active patients", total)],
            Totals(("male", Of(aged, Gender.Male)), ("female", Of(aged, Gender.Female)), ("other", total - Of(aged, Gender.Male) - Of(aged, Gender.Female)), ("total", total)),
            new ReportChart("bars", "band", ["total"]));
    }

    private static int Years(DateOnly born, DateOnly today) => Math.Max(0, today.Year - born.Year - (today < born.AddYears(today.Year - born.Year) ? 1 : 0));

    private static int Of(List<(int? Age, Gender Gender, int Count)> people, Gender gender) => people.Where(p => p.Gender == gender).Sum(p => p.Count);

    private static IReadOnlyDictionary<string, object?> Line(string label, List<(int? Age, Gender Gender, int Count)> people)
    {
        var (male, female, total) = (Of(people, Gender.Male), Of(people, Gender.Female), people.Sum(p => p.Count));
        return Row(("band", label), ("male", male), ("female", female), ("other", total - male - female), ("total", total));
    }
}

public sealed class AppointmentsByDoctorReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "appointments-by-doctor", Name = "Appointments by doctor", Category = ReportCategories.Patients, Icon = "CalendarClock",
        Description = "Appointments booked, seen, cancelled and missed for each doctor.",
        Permissions = [P.Report.Patients], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["no show", "missed", "booking"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var groups = await Appointments(Db, run).GroupBy(a => new { a.Doctor.DisplayName, a.Status }).Select(g => new { g.Key.DisplayName, g.Key.Status, Count = g.Count() }).ToListAsync(cancellationToken);
        int Of(IEnumerable<int> counts) => counts.Sum();
        int By(AppointmentStatus status, string? doctor = null) => Of(groups.Where(g => g.Status == status && (doctor == null || g.DisplayName == doctor)).Select(g => g.Count));
        var rows = groups.GroupBy(g => g.DisplayName).OrderByDescending(g => g.Sum(x => x.Count)).ThenBy(g => g.Key).Select(g =>
        {
            var (all, missed) = (g.Sum(x => x.Count), By(AppointmentStatus.NoShow, g.Key));
            return Row(("doctor", g.Key), ("booked", all), ("completed", By(AppointmentStatus.Completed, g.Key)), ("cancelled", By(AppointmentStatus.Cancelled, g.Key)), ("noShow", missed), ("noShowRate", Percent(missed, all)));
        }).ToList();
        var total = groups.Sum(g => g.Count);
        return Whole(
            run,
            [new("doctor", "Doctor"), new("booked", "Booked", T.Number, Total: true), new("completed", "Seen", T.Number, Total: true), new("cancelled", "Cancelled", T.Number, Total: true), new("noShow", "Did not come", T.Number, Total: true), new("noShowRate", "Did not come %", T.Percent)],
            rows,
            [Count("booked", "Appointments", total), Count("completed", "Seen", By(AppointmentStatus.Completed)), Count("noShow", "Did not come", By(AppointmentStatus.NoShow))],
            Totals(("booked", total), ("completed", By(AppointmentStatus.Completed)), ("cancelled", By(AppointmentStatus.Cancelled)), ("noShow", By(AppointmentStatus.NoShow))),
            new ReportChart("bars", "doctor", ["booked"]));
    }
}

public sealed class FollowUpsDueReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "follow-ups-due", Name = "Follow-ups due", Category = ReportCategories.Patients, Icon = "CalendarCheck",
        Description = "Patients asked to come back by a date who have not been seen yet, longest overdue first.",
        Permissions = [P.Report.Patients], Parameters = [Ask.AsOf, Ask.Branch, Ask.Doctor], Keywords = ["recall", "overdue", "return"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var on = run.On ?? run.Today;
        var query = Db.FollowUps.AsNoTracking().Where(f => f.DueOn <= on && (f.Status == FollowUpStatus.Planned || f.Status == FollowUpStatus.Booked));
        if (run.BranchId is { } branch) query = query.Where(f => f.BranchId == branch);
        if (run.DoctorId is { } doctor) query = query.Where(f => f.DoctorId == doctor);
        var total = await query.CountAsync(cancellationToken);
        var booked = await query.CountAsync(f => f.Status == FollowUpStatus.Booked, cancellationToken);
        var rows = await query.OrderBy(f => f.DueOn).ThenBy(f => f.Id).Take(run.MaxRows + 1)
            .Select(f => new { f.DueOn, f.Patient.Code, f.Patient.FullName, f.Patient.Phone, Doctor = f.Doctor.DisplayName, f.Status }).ToListAsync(cancellationToken);
        return new ReportData
        {
            Columns =
            [
                new("dueOn", "Due", T.Date), new("daysLate", "Days late", T.Number), new("code", "Record no.", T.Code), new("name", "Patient"), new("phone", "Phone"), new("doctor", "Doctor"),
                new("status", "Status", T.Status, Vocabulary: V.FollowUpStatus),
            ],
            Rows = rows.Select(f => Row(("dueOn", f.DueOn), ("daysLate", on.DayNumber - f.DueOn.DayNumber), ("code", f.Code), ("name", f.FullName), ("phone", f.Phone), ("doctor", f.Doctor), ("status", Camel(f.Status)))).ToList(),
            TotalRows = total,
            Summary = [Count("due", "Due", total), Count("booked", "Already booked", booked)],
        };
    }
}

/* ── Clinical ────────────────────────────────────────────────────────────── */

public sealed class ConsultationsDailyReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "consultations-daily", Name = "Consultations by day", Category = ReportCategories.Clinical, Icon = "ChartLine",
        Description = "How many patients were seen each day, and how many of those records are signed.",
        Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["visits", "daily", "activity"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var days = await Encounters(run).GroupBy(e => e.VisitDate)
            .Select(g => new { Day = g.Key, Count = g.Count(), Signed = g.Count(e => e.SignedAt != null), Patients = g.Select(e => e.PatientId).Distinct().Count() }).OrderBy(g => g.Day).ToListAsync(cancellationToken);
        var (total, signed) = (days.Sum(d => d.Count), days.Sum(d => d.Signed));
        return Whole(
            run,
            [new("day", "Date", T.Date), new("consultations", "Consultations", T.Number, Total: true), new("patients", "Patients", T.Number), new("signed", "Signed", T.Number, Total: true), new("unsigned", "Not signed", T.Number, Total: true)],
            days.Select(d => Row(("day", d.Day), ("consultations", d.Count), ("patients", d.Patients), ("signed", d.Signed), ("unsigned", d.Count - d.Signed))).ToList(),
            [Count("consultations", "Consultations", total), Count("unsigned", "Not signed", total - signed, total > signed ? "warning" : null)],
            Totals(("consultations", total), ("signed", signed), ("unsigned", total - signed)),
            new ReportChart("columns", "day", ["consultations"]));
    }
}

public sealed class ConsultationsByDoctorReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "consultations-by-doctor", Name = "Consultations by doctor", Category = ReportCategories.Clinical, Icon = "Stethoscope",
        Description = "Each doctor's consultations, different patients, and records still to sign.",
        Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch], Keywords = ["workload"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var rows = await Encounters(run).GroupBy(e => new { e.DoctorId, e.Doctor.DisplayName, e.Doctor.Speciality })
            .Select(g => new { g.Key.DisplayName, g.Key.Speciality, Count = g.Count(), Patients = g.Select(e => e.PatientId).Distinct().Count(), Signed = g.Count(e => e.SignedAt != null) })
            .OrderByDescending(g => g.Count).ThenBy(g => g.DisplayName).ToListAsync(cancellationToken);
        var (total, signed) = (rows.Sum(r => r.Count), rows.Sum(r => r.Signed));
        return Whole(
            run,
            [new("doctor", "Doctor"), new("speciality", "Speciality"), new("consultations", "Consultations", T.Number, Total: true), new("patients", "Patients", T.Number), new("signed", "Signed", T.Number, Total: true), new("unsigned", "Not signed", T.Number, Total: true)],
            rows.Select(r => Row(("doctor", r.DisplayName), ("speciality", r.Speciality), ("consultations", r.Count), ("patients", r.Patients), ("signed", r.Signed), ("unsigned", r.Count - r.Signed))).ToList(),
            [Count("consultations", "Consultations", total), Count("unsigned", "Not signed", total - signed, total > signed ? "warning" : null)],
            Totals(("consultations", total), ("signed", signed), ("unsigned", total - signed)),
            new ReportChart("bars", "doctor", ["consultations"]));
    }
}

public sealed class DiagnosesReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "diagnoses", Name = "Diagnoses", Category = ReportCategories.Clinical, Icon = "ClipboardList",
        Description = "How often each diagnosis was recorded, confirmed and provisional.",
        Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["icd", "disease", "morbidity"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var rows = await (from e in Encounters(run) from d in e.Diagnoses select new { d.Code, d.Name, d.IsConfirmed, e.PatientId })
            .GroupBy(d => new { d.Code, d.Name })
            .Select(g => new { g.Key.Code, g.Key.Name, Count = g.Count(), Confirmed = g.Count(d => d.IsConfirmed), Patients = g.Select(d => d.PatientId).Distinct().Count() })
            .OrderByDescending(g => g.Count).ThenBy(g => g.Name).ToListAsync(cancellationToken);
        var (total, confirmed) = (rows.Sum(r => r.Count), rows.Sum(r => r.Confirmed));
        return Whole(
            run,
            [new("code", "Code", T.Code), new("name", "Diagnosis"), new("count", "Times", T.Number, Total: true), new("patients", "Patients", T.Number), new("confirmed", "Confirmed", T.Number, Total: true), new("provisional", "Provisional", T.Number, Total: true), new("share", "Share", T.Percent)],
            rows.Select(r => Row(("code", r.Code), ("name", r.Name), ("count", r.Count), ("patients", r.Patients), ("confirmed", r.Confirmed), ("provisional", r.Count - r.Confirmed), ("share", Percent(r.Count, total)))).ToList(),
            [Count("diagnoses", "Diagnoses recorded", total), Count("different", "Different diagnoses", rows.Count)],
            Totals(("count", total), ("confirmed", confirmed), ("provisional", total - confirmed)));
    }
}

public sealed class MedicinesPrescribedReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "medicines-prescribed", Name = "Medicines prescribed", Category = ReportCategories.Clinical, Icon = "Pill",
        Description = "How often each medicine appears on a signed prescription.",
        Permissions = [P.Report.Clinical], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["drugs", "prescriptions", "pharmacy"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var rows = await (from p in Prescriptions(Db, run) from i in p.Items select new { i.MedicineName, i.GenericName, i.Strength, p.PatientId, p.Id })
            .GroupBy(i => new { i.MedicineName, i.GenericName, i.Strength })
            .Select(g => new { g.Key.MedicineName, g.Key.GenericName, g.Key.Strength, Count = g.Select(i => i.Id).Distinct().Count(), Patients = g.Select(i => i.PatientId).Distinct().Count() })
            .OrderByDescending(g => g.Count).ThenBy(g => g.MedicineName).ToListAsync(cancellationToken);
        var prescriptions = await Prescriptions(Db, run).CountAsync(cancellationToken);
        return Whole(
            run,
            [new("medicine", "Medicine"), new("generic", "Generic name"), new("strength", "Strength"), new("prescriptions", "Prescriptions", T.Number), new("patients", "Patients", T.Number)],
            rows.Select(r => Row(("medicine", r.MedicineName), ("generic", r.GenericName), ("strength", r.Strength), ("prescriptions", r.Count), ("patients", r.Patients))).ToList(),
            [Count("prescriptions", "Signed prescriptions", prescriptions), Count("medicines", "Different medicines", rows.Count)]);
    }
}

public sealed class UnsignedConsultationsReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "unsigned-consultations", Name = "Consultations to sign", Category = ReportCategories.Clinical, Icon = "FilePen",
        Description = "Consultations nobody has signed yet, oldest first.",
        Permissions = [P.Report.Clinical], Parameters = [Ask.Dates("year"), Ask.Branch, Ask.Doctor], Keywords = ["draft", "pending", "incomplete"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var query = Encounters(run).Where(e => e.SignedAt == null);
        var total = await query.CountAsync(cancellationToken);
        var rows = await query.OrderBy(e => e.VisitDate).ThenBy(e => e.Id).Take(run.MaxRows + 1)
            .Select(e => new { e.VisitDate, e.Number, e.Patient.Code, e.Patient.FullName, Doctor = e.Doctor.DisplayName, e.Status }).ToListAsync(cancellationToken);
        return new ReportData
        {
            Columns =
            [
                new("visitDate", "Date", T.Date), new("number", "Number", T.Code), new("code", "Record no.", T.Code), new("patient", "Patient"), new("doctor", "Doctor"),
                new("status", "Status", T.Status, Vocabulary: V.EncounterStatus), new("days", "Days waiting", T.Number),
            ],
            Rows = rows.Select(e => Row(("visitDate", e.VisitDate), ("number", e.Number), ("code", e.Code), ("patient", e.FullName), ("doctor", e.Doctor), ("status", Camel(e.Status)), ("days", run.Today.DayNumber - e.VisitDate.DayNumber))).ToList(),
            TotalRows = total,
            Summary = [Count("unsigned", "To sign", total, total > 0 ? "warning" : null)],
        };
    }
}

/* ── Laboratory ──────────────────────────────────────────────────────────── */

public sealed class LabTestsReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "lab-tests", Name = "Laboratory tests", Category = ReportCategories.Laboratory, Icon = "FlaskConical",
        Description = "How often each test was asked for, reported, and outside its reference range.",
        Permissions = [P.Report.Laboratory], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["abnormal", "volume"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var rows = await (from o in LabOrders(Db, run) from i in o.Items select new { i.TestCode, i.TestName, Reported = o.VerifiedAt != null, i.Flag })
            .GroupBy(i => new { i.TestCode, i.TestName })
            .Select(g => new { g.Key.TestCode, g.Key.TestName, Count = g.Count(), Reported = g.Count(i => i.Reported), Flagged = g.Count(i => i.Reported && i.Flag != null) })
            .OrderByDescending(g => g.Count).ThenBy(g => g.TestName).ToListAsync(cancellationToken);
        var (total, reported, flagged) = (rows.Sum(r => r.Count), rows.Sum(r => r.Reported), rows.Sum(r => r.Flagged));
        return Whole(
            run,
            [new("code", "Code", T.Code), new("test", "Test"), new("requested", "Requested", T.Number, Total: true), new("reported", "Reported", T.Number, Total: true), new("flagged", "Outside range", T.Number, Total: true), new("rate", "Outside range %", T.Percent)],
            rows.Select(r => Row(("code", r.TestCode), ("test", r.TestName), ("requested", r.Count), ("reported", r.Reported), ("flagged", r.Flagged), ("rate", Percent(r.Flagged, r.Reported)))).ToList(),
            [Count("requested", "Tests requested", total), Count("reported", "Reported", reported), Count("flagged", "Outside range", flagged)],
            Totals(("requested", total), ("reported", reported), ("flagged", flagged)));
    }
}

public sealed class LabTurnaroundReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "lab-turnaround", Name = "Laboratory turnaround", Category = ReportCategories.Laboratory, Icon = "Timer",
        Description = "Hours from request to verified result for each order, slowest first; open orders are counted to now.",
        Permissions = [P.Report.Laboratory], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor], Keywords = ["speed", "waiting", "delay"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var orders = await LabOrders(Db, run).Select(o => new { o.Number, o.RequestedAt, o.Patient.FullName, Doctor = o.Doctor.DisplayName, o.IsUrgent, o.Status, o.VerifiedAt }).ToListAsync(cancellationToken);
        var rows = orders.Select(o => (Order: o, Hours: Math.Round((decimal)((o.VerifiedAt ?? now) - o.RequestedAt).TotalHours, 1))).OrderByDescending(o => o.Hours).ToList();
        var done = rows.Where(r => r.Order.VerifiedAt is not null).ToList();
        return Whole(
            run,
            [
                new("requestedAt", "Requested", T.DateTime), new("number", "Number", T.Code), new("patient", "Patient"), new("doctor", "Doctor"), new("priority", "Priority"),
                new("status", "Status", T.Status, Vocabulary: V.LabOrderStatus), new("verifiedAt", "Verified", T.DateTime), new("hours", "Hours", T.Quantity),
            ],
            rows.Select(r => Row(("requestedAt", r.Order.RequestedAt), ("number", r.Order.Number), ("patient", r.Order.FullName), ("doctor", r.Order.Doctor), ("priority", r.Order.IsUrgent ? "Urgent" : "Routine"), ("status", Camel(r.Order.Status)), ("verifiedAt", r.Order.VerifiedAt), ("hours", r.Hours))).ToList(),
            [Count("orders", "Orders", rows.Count), Count("open", "Still open", rows.Count - done.Count), new("average", "Average hours", done.Count == 0 ? null : Math.Round(done.Average(r => r.Hours), 1), T.Quantity)]);
    }
}

public sealed class AbnormalResultsReport(IAppDbContext db) : SqlReport(db)
{
    public override ReportDescriptor Descriptor { get; } = new()
    {
        Id = "lab-abnormal", Name = "Results outside range", Category = ReportCategories.Laboratory, Icon = "TriangleAlert",
        Description = "Every verified result below or above its reference range, newest first.",
        Permissions = [P.Report.Laboratory], Parameters = [Ask.Dates(), Ask.Branch, Ask.Doctor, Ask.Patient], Keywords = ["high", "low", "abnormal", "critical"],
    };

    public override async Task<ReportData> RunAsync(ReportRun run, CancellationToken cancellationToken = default)
    {
        var query = from o in LabOrders(Db, run)
                    where o.VerifiedAt != null
                    from i in o.Items
                    where i.Flag != null
                    select new { o.VerifiedAt, o.Number, o.Patient.Code, o.Patient.FullName, Doctor = o.Doctor.DisplayName, i.TestName, i.Result, i.Unit, i.Flag, ItemId = i.Id };
        var total = await query.CountAsync(cancellationToken);
        var rows = await query.OrderByDescending(r => r.VerifiedAt).ThenByDescending(r => r.ItemId).Take(run.MaxRows + 1).ToListAsync(cancellationToken);
        return new ReportData
        {
            Columns =
            [
                new("verifiedAt", "Verified", T.DateTime), new("number", "Order", T.Code), new("code", "Record no.", T.Code), new("patient", "Patient"), new("doctor", "Doctor"), new("test", "Test"),
                new("result", "Result"), new("unit", "Unit"), new("flag", "Flag", T.Status, Vocabulary: V.LabFlag),
            ],
            Rows = rows.Select(r => Row(("verifiedAt", r.VerifiedAt), ("number", r.Number), ("code", r.Code), ("patient", r.FullName), ("doctor", r.Doctor), ("test", r.TestName), ("result", r.Result), ("unit", r.Unit), ("flag", r.Flag))).ToList(),
            TotalRows = total,
            Summary = [Count("results", "Results outside range", total)],
        };
    }
}
