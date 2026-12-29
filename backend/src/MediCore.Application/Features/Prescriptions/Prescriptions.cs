using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Posting;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Catalogs;
using MediCore.Application.Features.LetterPads;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Prescriptions;

public sealed record PrescriptionDto(
    int Id, string Number, int PatientId, string PatientName, string PatientCode, int DoctorId, string DoctorName, int BranchId, int? EncounterId, DateOnly IssuedOn,
    PrescriptionStatus Status, string? Notes, IReadOnlyList<PrescriptionLine> Items, DateTime? SignedAt, DateTime? ReleasedAt, DateTime? DispensedAt,
    string? CancelReason, string? AllergyOverride, string RowVersion, bool IsMine,
    /// <summary>Medicines here that match an allergy on the patient's record.</summary>
    IReadOnlyList<AllergyAlertDto> Alerts,
    string? NotesUrdu);

public sealed record AllergyAlertDto(string Medicine, string Substance, AllergySeverity Severity, string? Reaction);

public sealed record SavePrescriptionRequest(int PatientId, int? DoctorId, int? BranchId, int? EncounterId, string? Notes, IReadOnlyList<PrescriptionLine> Items, string? RowVersion = null, string? NotesUrdu = null);

/// <summary>What the form offers, from the letter pad the doctor prints on.</summary>
public sealed record PrescriptionWritingDto(bool Urdu);

public sealed record SignPrescriptionRequest(string? AllergyOverride);

public sealed class SavePrescriptionRequestValidator : AbstractValidator<SavePrescriptionRequest>
{
    public SavePrescriptionRequestValidator()
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.Notes).MaximumLength(2000);
        RuleFor(x => x.NotesUrdu).MaximumLength(2000);
        RuleFor(x => x.Items).NotNull().Must(i => i.Count <= 50).WithMessage("Up to 50 medicines.");
        RuleForEach(x => x.Items).SetValidator(new PrescriptionLineValidator());
    }
}

public sealed class SignPrescriptionRequestValidator : AbstractValidator<SignPrescriptionRequest>
{
    public SignPrescriptionRequestValidator() => RuleFor(x => x.AllergyOverride).MaximumLength(1000);
}

public sealed class PrescriptionRow
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public DateOnly IssuedOn { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public int DoctorId { get; set; }
    public string DoctorName { get; set; } = string.Empty;
    public int BranchId { get; set; }
    public int Medicines { get; set; }
    public PrescriptionStatus Status { get; set; }
    public DateTime? SignedAt { get; set; }
    public DateTime CreatedAt { get; set; }
}

public static class PrescriptionsGrid
{
    public const string Id = "prescriptions";

    public static GridDefinition<PrescriptionRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Prescription.View],
        DefaultSort = new GridSort("createdAt", GridSort.Descending),
        SearchColumns = ["number", "patientName", "patientCode", "doctorName"],
        Params = new Dictionary<string, GridParam>
        {
            ["patientId"] = new(GridParamType.Number), ["doctorId"] = new(GridParamType.Number), ["branchId"] = new(GridParamType.Number),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("number", "Number"),
            GridColumn.Date("issuedOn", "Date"),
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Number("doctorId", "Doctor id") with { HiddenByDefault = true },
            GridColumn.Text("doctorName", "Doctor"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Number("medicines", "Medicines"),
            GridColumn.Enum("status", "Status") with { AlwaysInclude = true },
            GridColumn.DateTime("signedAt", "Signed"),
            GridColumn.DateTime("createdAt", "Written") with { HiddenByDefault = true },
        ],
        Source = ctx => ctx.Db.Prescriptions.Select(p => new PrescriptionRow
        {
            Id = p.Id, Number = p.Number, IssuedOn = p.IssuedOn, PatientId = p.PatientId, PatientCode = p.Patient.Code, PatientName = p.Patient.FullName,
            DoctorId = p.DoctorId, DoctorName = p.Doctor.DisplayName, BranchId = p.BranchId, Medicines = p.Items.Count, Status = p.Status, SignedAt = p.SignedAt, CreatedAt = p.CreatedAt,
        }),
    };
}

/// <summary>Prescriptions are drafted by whoever may write them and signed by their doctor alone (spec §7).</summary>
public sealed class PrescriptionService(IAppDbContext db, IDocumentNumberGenerator numbers, IRowLocks locks, IBusinessClock clock, ICurrentUser user, RecordKeeper records, LetterPadService pads)
{
    public async Task<PrescriptionWritingDto> WritingAsync(int? doctorId, CancellationToken cancellationToken = default) =>
        new((await pads.ForDoctorAsync(doctorId, cancellationToken)).Body.Urdu);

    public async Task<PrescriptionDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var p = await LoadAsync(id, tracking: false, cancellationToken);
        await records.OpenedAsync(p.PatientId, "Prescription", id, p.BranchId, cancellationToken);
        return await ToDtoAsync(p, cancellationToken);
    }

    public async Task<PrescriptionDto> SaveAsync(int? id, SavePrescriptionRequest request, CancellationToken cancellationToken = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        Prescription prescription;
        if (id is null)
        {
            await records.RequirePatientAsync(request.PatientId, cancellationToken);
            var visit = await records.VisitAsync(request.EncounterId, request.PatientId, cancellationToken);
            var doctor = await records.RequireDoctorAsync(visit?.DoctorId ?? request.DoctorId, cancellationToken);
            var branchId = await records.BranchAsync(visit?.BranchId ?? request.BranchId, cancellationToken);
            prescription = new Prescription(
                await numbers.NextAsync(SequenceKind.Prescription, cancellationToken), request.PatientId, doctor.Id, branchId, visit?.Id, await clock.TodayAsync(cancellationToken));
            db.Prescriptions.Add(prescription);
        }
        else
        {
            prescription = await LoadAsync(id.Value, tracking: true, cancellationToken);
            db.ExpectRowVersion(prescription, request.RowVersion);
        }

        var ids = request.Items.Select(i => i.MedicineId).OfType<int>().Distinct().ToList();
        if (await db.Medicines.IgnoreQueryFilters(QueryFilters.Deleted).CountAsync(m => ids.Contains(m.Id), cancellationToken) != ids.Count)
        {
            throw ValidationFailedException.ForField("items", "One of these medicines is not in the catalogue.");
        }

        prescription.Write(request.Notes, request.NotesUrdu, request.Items.Select((line, index) => new PrescriptionItem(index + 1, line)));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await ToDtoAsync(await LoadAsync(prescription.Id, tracking: false, cancellationToken), cancellationToken);
    }

    /// <summary>
    /// The doctor's signature. A medicine that matches a recorded allergy stops it until the doctor
    /// says why it is given all the same; the reason stays on the prescription (spec §7).
    /// </summary>
    public Task<PrescriptionDto> SignAsync(int id, SignPrescriptionRequest request, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: true, async p =>
        {
            p.EnsureCanSign();
            var alerts = await AlertsAsync(p, cancellationToken);
            if (alerts.Count > 0 && Text.Clean(request.AllergyOverride) is null)
            {
                throw new BusinessRuleException(
                    ErrorCodes.AllergyConflict,
                    $"The patient is recorded as allergic to {string.Join(", ", alerts.Select(a => a.Substance).Distinct(StringComparer.OrdinalIgnoreCase))}. Change the medicine, or give a reason to prescribe it.",
                    new Dictionary<string, object?> { ["alerts"] = alerts });
            }

            p.Sign(records.UserId, records.Now, alerts.Count > 0 ? request.AllergyOverride : null);
        }, cancellationToken);

    public Task<PrescriptionDto> DispenseAsync(int id, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: false, p => { p.Dispense(records.Now); return Task.CompletedTask; }, cancellationToken);

    public Task<PrescriptionDto> ReleaseAsync(int id, bool release, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: true, p => { if (release) p.Release(records.Now); else p.Withhold(); return Task.CompletedTask; }, cancellationToken);

    public async Task<PrescriptionDto> CancelAsync(int id, string reason, CancellationToken cancellationToken = default)
    {
        var signed = await db.Prescriptions.AnyAsync(p => p.Id == id && p.SignedAt != null, cancellationToken);
        return await ChangeAsync(id, own: signed, p => { p.Cancel(reason); return Task.CompletedTask; }, cancellationToken);
    }

    private async Task<PrescriptionDto> ChangeAsync(int id, bool own, Func<Prescription, Task> change, CancellationToken cancellationToken)
    {
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            await locks.LockAsync<Prescription>(id, cancellationToken);
            var prescription = await LoadAsync(id, tracking: true, cancellationToken);
            if (own)
            {
                await records.RequireOwnAsync(prescription.DoctorId, cancellationToken);
            }

            await change(prescription);
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        return await ToDtoAsync(await LoadAsync(id, tracking: false, cancellationToken), cancellationToken);
    }

    private async Task<Prescription> LoadAsync(int id, bool tracking, CancellationToken cancellationToken)
    {
        var query = db.Prescriptions.Include(p => p.Items).Include(p => p.Patient).Include(p => p.Doctor);
        return await (tracking ? query : query.AsNoTracking()).SingleOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw NotFoundException.For("Prescription", id);
    }

    /// <summary>A match on names, to make somebody look: it knows nothing of drug classes and is no substitute for the doctor.</summary>
    private async Task<IReadOnlyList<AllergyAlertDto>> AlertsAsync(Prescription prescription, CancellationToken cancellationToken)
    {
        var allergies = await db.Allergies.AsNoTracking().Where(a => a.PatientId == prescription.PatientId && a.IsActive).ToListAsync(cancellationToken);
        return AllergyCheck.Find(allergies, prescription.Items);
    }

    private async Task<PrescriptionDto> ToDtoAsync(Prescription p, CancellationToken cancellationToken) => new(
        p.Id, p.Number, p.PatientId, p.Patient.FullName, p.Patient.Code, p.DoctorId, p.Doctor.DisplayName, p.BranchId, p.EncounterId, p.IssuedOn, p.Status, p.Notes,
        p.Items.OrderBy(i => i.Position).Select(i => i.ToLine()).ToList(), p.SignedAt, p.ReleasedAt, p.DispensedAt, p.CancelReason, p.AllergyOverride,
        RowVersions.Encode(p.RowVersion), p.Doctor.UserId is not null && p.Doctor.UserId == user.UserId, await AlertsAsync(p, cancellationToken), p.NotesUrdu);
}

/// <summary>Compares what is prescribed with what the patient is recorded as allergic to, by name.</summary>
public static class AllergyCheck
{
    public static IReadOnlyList<AllergyAlertDto> Find(IEnumerable<Allergy> allergies, IEnumerable<PrescriptionItem> items)
    {
        var known = allergies.Where(a => a.Category is AllergyCategory.Drug or AllergyCategory.Other).ToList();
        return (from item in items
                from allergy in known
                where Matches(allergy.Substance, item.MedicineName) || Matches(allergy.Substance, item.GenericName)
                select new AllergyAlertDto(item.MedicineName, allergy.Substance, allergy.Severity, allergy.Reaction)).ToList();
    }

    /// <summary>A word of one is in the other: "Amoxicillin" finds "Amoxicillin + clavulanic acid", and "penicillins" finds "Penicillin V".</summary>
    private static bool Matches(string substance, string? medicine)
    {
        if (string.IsNullOrWhiteSpace(medicine))
        {
            return false;
        }

        var (a, b) = (Words(substance), Words(medicine));
        return a.Any(x => b.Any(y => x == y || (x.Length >= 5 && y.Length >= 5 && (x.StartsWith(y, StringComparison.Ordinal) || y.StartsWith(x, StringComparison.Ordinal)))));
    }

    private static readonly HashSet<string> Common = new(StringComparer.Ordinal) { "acid", "sodium", "potassium", "calcium", "tablet", "syrup", "drugs", "with", "and" };

    private static List<string> Words(string text) =>
        text.ToLowerInvariant().Split([' ', '+', '/', ',', '-', '(', ')'], StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 3 && !Common.Contains(w)).ToList();
}
