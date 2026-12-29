using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Application.Features.Patients;

/// <summary>
/// A patient's background — history, allergies, conditions — and the timeline. The background is the
/// whole clinic's: an allergy noted at one branch must be seen at every other.
/// </summary>
public sealed class PatientRecordService(IAppDbContext db, RecordKeeper records, ICurrentPermissions permissions)
{
    private const int TimelinePerKind = 200;

    public async Task<PatientBackgroundDto> BackgroundAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var recent = DateOnly.FromDateTime(records.Now.AddDays(-90));
        var background = new PatientBackgroundDto(
            await AllergiesAsync(patientId, cancellationToken),
            await db.PatientConditions.AsNoTracking().Where(c => c.PatientId == patientId).OrderBy(c => c.ResolvedOn != null).ThenByDescending(c => c.OnsetOn)
                .Select(c => new ConditionDto(c.Id, c.DiagnosisId, db.Diagnoses.Where(d => d.Id == c.DiagnosisId).Select(d => d.Code).FirstOrDefault(), c.Name, c.OnsetOn, c.ResolvedOn, c.Notes))
                .ToListAsync(cancellationToken),
            await db.HistoryEntries.AsNoTracking().Where(h => h.PatientId == patientId).OrderBy(h => h.Kind).ThenByDescending(h => h.OccurredOn).ThenByDescending(h => h.Id)
                .Select(h => new HistoryEntryDto(h.Id, h.Kind, h.Title, h.Details, h.Relation, h.OccurredOn, h.IsCurrent, h.CreatedAt))
                .ToListAsync(cancellationToken),
            (await permissions.GetAsync(cancellationToken)).Has(P.Prescription.View)
                ? await (from p in db.Prescriptions.AsNoTracking()
                         where p.PatientId == patientId && (p.Status == PrescriptionStatus.Signed || p.Status == PrescriptionStatus.Dispensed) && p.IssuedOn >= recent
                         from i in p.Items
                         orderby p.IssuedOn descending, i.Position
                         select new CurrentMedicineDto(i.MedicineName + (i.Strength == null ? "" : " " + i.Strength), i.Dose, i.Frequency, i.Duration, p.IssuedOn, p.Doctor.DisplayName))
                    .Take(50).ToListAsync(cancellationToken)
                : []);
        await records.OpenedAsync(patientId, "Medical history", null, null, cancellationToken);
        return background;
    }

    public async Task<IReadOnlyList<AllergyDto>> AllergiesAsync(int patientId, CancellationToken cancellationToken = default) =>
        await db.Allergies.AsNoTracking().Where(a => a.PatientId == patientId).OrderByDescending(a => a.IsActive).ThenByDescending(a => a.Severity).ThenBy(a => a.Substance)
            .Select(a => new AllergyDto(a.Id, a.Substance, a.Category, a.Severity, a.Reaction, a.NotedOn, a.IsActive))
            .ToListAsync(cancellationToken);

    public async Task SaveHistoryAsync(int patientId, int? id, SaveHistoryEntryRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var entry = id is { } existing
            ? await db.HistoryEntries.SingleOrDefaultAsync(h => h.Id == existing && h.PatientId == patientId, cancellationToken) ?? throw NotFoundException.For("History entry", existing)
            : db.HistoryEntries.Add(new HistoryEntry(patientId, request.Kind)).Entity;
        entry.Update(request.Kind, request.Title, request.Details, request.Relation, request.OccurredOn, request.IsCurrent);
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task SaveAllergyAsync(int patientId, int? id, SaveAllergyRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var allergy = id is { } existing
            ? await db.Allergies.SingleOrDefaultAsync(a => a.Id == existing && a.PatientId == patientId, cancellationToken) ?? throw NotFoundException.For("Allergy", existing)
            : db.Allergies.Add(new Allergy(patientId)).Entity;
        allergy.Update(request.Substance, request.Category, request.Severity, request.Reaction, request.NotedOn, request.IsActive);
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task SaveConditionAsync(int patientId, int? id, SaveConditionRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        if (request.DiagnosisId is { } diagnosis && !await db.Diagnoses.AnyAsync(d => d.Id == diagnosis, cancellationToken))
        {
            throw ValidationFailedException.ForField("diagnosisId", "That diagnosis is not in the catalogue.");
        }

        var condition = id is { } existing
            ? await db.PatientConditions.SingleOrDefaultAsync(c => c.Id == existing && c.PatientId == patientId, cancellationToken) ?? throw NotFoundException.For("Condition", existing)
            : db.PatientConditions.Add(new PatientCondition(patientId)).Entity;
        condition.Update(request.DiagnosisId, request.Name, request.OnsetOn, request.ResolvedOn, request.Notes);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Entered in error: hidden from the record, kept in the database and in the audit log.</summary>
    public async Task RemoveAsync(int patientId, string kind, int id, CancellationToken cancellationToken = default)
    {
        object? entry = kind switch
        {
            "history" => await db.HistoryEntries.SingleOrDefaultAsync(e => e.Id == id && e.PatientId == patientId, cancellationToken),
            "allergies" => await db.Allergies.SingleOrDefaultAsync(e => e.Id == id && e.PatientId == patientId, cancellationToken),
            "conditions" => await db.PatientConditions.SingleOrDefaultAsync(e => e.Id == id && e.PatientId == patientId, cancellationToken),
            _ => null,
        };
        db.Entry(entry ?? throw new NotFoundException("There is no such entry.")).State = EntityState.Deleted;
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Everything that happened to a patient, newest first — of the kinds, and at the branches, this caller may see.</summary>
    public async Task<IReadOnlyList<TimelineItemDto>> TimelineAsync(int patientId, int? encounterId = null, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var can = await permissions.GetAsync(cancellationToken);
        var branches = await db.Branches.IgnoreQueryFilters(QueryFilters.Deleted).ToDictionaryAsync(b => b.Id, b => b.Name, cancellationToken);
        var items = new List<TimelineItemDto>();
        string? Branch(int id) => branches.GetValueOrDefault(id);

        var visits = await db.Encounters.AsNoTracking().Where(e => e.PatientId == patientId && encounterId == null).OrderByDescending(e => e.StartedAt).Take(TimelinePerKind)
            .Select(e => new { e.Id, e.StartedAt, e.Number, e.ChiefComplaint, e.Status, Doctor = e.Doctor.DisplayName, e.BranchId, Diagnoses = e.Diagnoses.OrderByDescending(d => d.IsPrimary).Select(d => d.Name).ToList() })
            .ToListAsync(cancellationToken);
        items.AddRange(visits.Select(e => new TimelineItemDto(
            "encounter", e.Id, e.StartedAt, e.ChiefComplaint ?? e.Number, e.Diagnoses.Count > 0 ? string.Join("; ", e.Diagnoses) : null, Name(e.Status), e.Doctor, Branch(e.BranchId))));

        var vitals = await db.VitalSets.AsNoTracking().Where(v => v.PatientId == patientId && v.VoidedAt == null && (encounterId == null || v.EncounterId == encounterId)).OrderByDescending(v => v.MeasuredAt).Take(TimelinePerKind)
            .Select(v => new { v.Id, v.MeasuredAt, v.Systolic, v.Diastolic, v.Pulse, v.TemperatureC, v.WeightKg, v.BranchId })
            .ToListAsync(cancellationToken);
        items.AddRange(vitals.Select(v => new TimelineItemDto(
            "vitals", v.Id, v.MeasuredAt, "Vital signs",
            string.Join(", ", new[]
            {
                v.Systolic is null ? null : $"BP {v.Systolic}/{v.Diastolic} mmHg",
                v.Pulse is null ? null : $"pulse {v.Pulse}/min",
                v.TemperatureC is null ? null : FormattableString.Invariant($"{v.TemperatureC:0.0} °C"),
                v.WeightKg is null ? null : FormattableString.Invariant($"{v.WeightKg:0.0} kg"),
            }.OfType<string>()),
            null, null, Branch(v.BranchId))));

        var followUps = await db.FollowUps.AsNoTracking().Where(f => f.PatientId == patientId && (encounterId == null || f.EncounterId == encounterId)).OrderByDescending(f => f.CreatedAt).Take(TimelinePerKind)
            .Select(f => new { f.Id, f.CreatedAt, f.DueOn, f.Instructions, f.Status, Doctor = f.Doctor.DisplayName, f.BranchId })
            .ToListAsync(cancellationToken);
        items.AddRange(followUps.Select(f => new TimelineItemDto(
            "followUp", f.Id, f.CreatedAt, $"Follow-up due {f.DueOn:yyyy-MM-dd}", f.Instructions, Name(f.Status), f.Doctor, Branch(f.BranchId))));

        var letters = await db.ClinicalLetters.AsNoTracking().Where(l => l.PatientId == patientId && (encounterId == null || l.EncounterId == encounterId)).OrderByDescending(l => l.CreatedAt).Take(TimelinePerKind)
            .Select(l => new { l.Id, l.CreatedAt, l.Subject, l.Recipient, Doctor = l.Doctor.DisplayName, l.BranchId })
            .ToListAsync(cancellationToken);
        items.AddRange(letters.Select(l => new TimelineItemDto("letter", l.Id, l.CreatedAt, l.Subject, l.Recipient, null, l.Doctor, Branch(l.BranchId))));

        if (can.Has(P.Prescription.View))
        {
            var prescriptions = await db.Prescriptions.AsNoTracking().Where(p => p.PatientId == patientId && (encounterId == null || p.EncounterId == encounterId)).OrderByDescending(p => p.CreatedAt).Take(TimelinePerKind)
                .Select(p => new { p.Id, p.CreatedAt, p.Number, p.Status, Doctor = p.Doctor.DisplayName, p.BranchId, Names = p.Items.OrderBy(i => i.Position).Select(i => i.MedicineName).ToList() })
                .ToListAsync(cancellationToken);
            items.AddRange(prescriptions.Select(p => new TimelineItemDto("prescription", p.Id, p.CreatedAt, $"Prescription {p.Number}", string.Join(", ", p.Names), Name(p.Status), p.Doctor, Branch(p.BranchId))));
        }

        if (can.Has(P.Lab.View))
        {
            var orders = await db.LabOrders.AsNoTracking().Where(o => o.PatientId == patientId && (encounterId == null || o.EncounterId == encounterId)).OrderByDescending(o => o.RequestedAt).Take(TimelinePerKind)
                .Select(o => new { o.Id, o.RequestedAt, o.Number, o.Status, Doctor = o.Doctor.DisplayName, o.BranchId, Names = o.Items.Select(i => i.TestName).ToList() })
                .ToListAsync(cancellationToken);
            items.AddRange(orders.Select(o => new TimelineItemDto("labOrder", o.Id, o.RequestedAt, $"Laboratory {o.Number}", string.Join(", ", o.Names), Name(o.Status), o.Doctor, Branch(o.BranchId))));
        }

        if (can.Has(P.Document.View))
        {
            var restricted = can.Has(P.Document.Restricted);
            var documents = await db.ClinicalDocuments.AsNoTracking().Where(d => d.PatientId == patientId && (restricted || d.Access == DocumentAccess.Clinical) && (encounterId == null || d.EncounterId == encounterId)).OrderByDescending(d => d.CreatedAt).Take(TimelinePerKind)
                .Select(d => new { d.Id, d.CreatedAt, d.Title, d.Type, d.BranchId })
                .ToListAsync(cancellationToken);
            items.AddRange(documents.Select(d => new TimelineItemDto("document", d.Id, d.CreatedAt, d.Title, Name(d.Type), null, null, Branch(d.BranchId))));
        }

        await records.OpenedAsync(patientId, "Timeline", null, null, cancellationToken);
        return items.OrderByDescending(i => i.At).ToList();
    }

    private static string Name<T>(T value)
        where T : struct, Enum =>
        System.Text.Json.JsonNamingPolicy.CamelCase.ConvertName(value.ToString());
}
