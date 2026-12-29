using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Posting;
using MediCore.Application.Features.Catalogs;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Encounters;

/// <summary>The consultation workspace (spec §4): start, write, review, sign, amend, release.</summary>
public sealed class EncounterService(IAppDbContext db, IDocumentNumberGenerator numbers, IRowLocks locks, IBusinessClock clock, ICurrentUser user, RecordKeeper records)
{
    public async Task<EncounterDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var encounter = await LoadAsync(id, tracking: false, cancellationToken);
        await records.OpenedAsync(encounter.PatientId, "Consultation", id, encounter.BranchId, cancellationToken);
        return await ToDtoAsync(encounter, cancellationToken);
    }

    public async Task<EncounterDto> StartAsync(StartEncounterRequest request, CancellationToken cancellationToken = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        Appointment? appointment = null;
        if (request.AppointmentId is { } appointmentId)
        {
            await locks.LockAsync<Appointment>(appointmentId, cancellationToken);
            appointment = await db.Appointments.SingleOrDefaultAsync(a => a.Id == appointmentId, cancellationToken) ?? throw NotFoundException.For("Appointment", appointmentId);
            appointment.Begin();
        }

        var patientId = appointment?.PatientId ?? request.PatientId ?? throw ValidationFailedException.ForField("patientId", "Choose a patient.");
        await records.RequirePatientAsync(patientId, cancellationToken);
        var doctor = await records.RequireDoctorAsync(appointment?.DoctorId ?? request.DoctorId, cancellationToken);
        var branchId = await records.BranchAsync(appointment?.BranchId ?? request.BranchId, cancellationToken);
        var encounter = new Encounter(
            await numbers.NextAsync(SequenceKind.Encounter, cancellationToken), patientId, doctor.Id, branchId, appointment?.Id, records.Now, await clock.TodayAsync(cancellationToken));
        db.Encounters.Add(encounter);
        await db.SaveChangesAsync(cancellationToken);
        if (appointment is not null)
        {
            await db.FollowUps.Where(f => f.AppointmentId == appointment.Id && f.Status == FollowUpStatus.Booked)
                .ExecuteUpdateAsync(s => s.SetProperty(f => f.Status, FollowUpStatus.Completed), cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(encounter.Id, cancellationToken);
    }

    public async Task<EncounterDto> SaveAsync(int id, SaveEncounterRequest request, CancellationToken cancellationToken = default)
    {
        var encounter = await LoadAsync(id, tracking: true, cancellationToken);
        db.ExpectRowVersion(encounter, request.RowVersion);
        if (request.TemplateId is { } templateId && templateId != encounter.TemplateId && !await db.ClinicalTemplates.AnyAsync(t => t.Id == templateId && t.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("templateId", "That template is not in use.");
        }

        if (request.TemplateValues is { Length: > 0 } values)
        {
            TemplateFields.ParseValues(values);
        }

        encounter.Write(new EncounterNotes(
            request.ChiefComplaint, request.Symptoms, request.HistoryOfPresentIllness, request.PastHistory, request.Examination, request.Findings,
            request.Assessment, request.TreatmentPlan, request.Advice, request.DoctorNotes, request.FollowUpOn, request.TemplateId, request.TemplateValues));
        encounter.SetDiagnoses(await DiagnosesAsync(request.Diagnoses, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
        return await ToDtoAsync(await LoadAsync(id, tracking: false, cancellationToken), cancellationToken);
    }

    public Task<EncounterDto> SubmitAsync(int id, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: false, e => e.SubmitForReview(), cancellationToken);

    /// <summary>The doctor's own act: nothing in the system signs for them (spec §4.3).</summary>
    public async Task<EncounterDto> SignAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await locks.LockAsync<Encounter>(id, cancellationToken);
        var encounter = await LoadAsync(id, tracking: true, cancellationToken);
        await records.RequireOwnAsync(encounter.DoctorId, cancellationToken);
        await EnsureTemplateFilledAsync(encounter, cancellationToken);
        encounter.Sign(records.UserId, records.Now);
        if (encounter.AppointmentId is { } appointmentId)
        {
            (await db.Appointments.SingleAsync(a => a.Id == appointmentId, cancellationToken)).Complete();
        }

        // A date the doctor asked to see them again becomes something somebody can act on.
        if (encounter.FollowUpOn is { } due && !await db.FollowUps.AnyAsync(f => f.EncounterId == id, cancellationToken))
        {
            db.FollowUps.Add(new FollowUp(encounter.PatientId, encounter.BranchId, encounter.DoctorId, id, due, null, encounter.Advice));
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await ToDtoAsync(await LoadAsync(id, tracking: false, cancellationToken), cancellationToken);
    }

    public Task<EncounterDto> AmendAsync(int id, AmendEncounterRequest request, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: true, e => e.Amend(request.Section, request.Text, request.Reason, records.UserId, user.UserName ?? "?", records.Now), cancellationToken);

    public Task<EncounterDto> ReleaseAsync(int id, bool release, CancellationToken cancellationToken = default) =>
        ChangeAsync(id, own: true, e => { if (release) e.Release(records.Now); else e.Withhold(); }, cancellationToken);

    public Task<EncounterDto> CancelAsync(int id, string reason, CancellationToken cancellationToken = default) =>
        ChangeAsync(
            id,
            own: false,
            async e =>
            {
                e.Cancel(reason);
                if (e.AppointmentId is { } appointmentId)
                {
                    (await db.Appointments.SingleAsync(a => a.Id == appointmentId, cancellationToken)).Reopen();
                }
            },
            cancellationToken);

    private Task<EncounterDto> ChangeAsync(int id, bool own, Action<Encounter> change, CancellationToken cancellationToken) =>
        ChangeAsync(id, own, e => { change(e); return Task.CompletedTask; }, cancellationToken);

    private async Task<EncounterDto> ChangeAsync(int id, bool own, Func<Encounter, Task> change, CancellationToken cancellationToken)
    {
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            await locks.LockAsync<Encounter>(id, cancellationToken);
            var encounter = await LoadAsync(id, tracking: true, cancellationToken);
            if (own)
            {
                await records.RequireOwnAsync(encounter.DoctorId, cancellationToken);
            }

            await change(encounter);
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        return await ToDtoAsync(await LoadAsync(id, tracking: false, cancellationToken), cancellationToken);
    }

    private async Task<Encounter> LoadAsync(int id, bool tracking, CancellationToken cancellationToken)
    {
        var query = db.Encounters.Include(e => e.Diagnoses).Include(e => e.Amendments).Include(e => e.Patient).Include(e => e.Doctor).AsSplitQuery();
        return await (tracking ? query : query.AsNoTracking()).SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Consultation", id);
    }

    /// <summary>A catalogue diagnosis is recorded in the catalogue's own words, not the browser's.</summary>
    private async Task<List<EncounterDiagnosis>> DiagnosesAsync(IReadOnlyList<DiagnosisLine> lines, CancellationToken cancellationToken)
    {
        var ids = lines.Select(l => l.DiagnosisId).OfType<int>().ToList();
        var known = await db.Diagnoses.AsNoTracking().IgnoreQueryFilters(QueryFilters.Deleted).Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, cancellationToken);
        return lines.Select(l =>
        {
            if (l.DiagnosisId is not { } id)
            {
                return new EncounterDiagnosis(null, l.Code, l.Name, l.IsPrimary, l.IsConfirmed, l.Notes);
            }

            var diagnosis = known.GetValueOrDefault(id) ?? throw ValidationFailedException.ForField("diagnoses", "One of these diagnoses is not in the catalogue.");
            return new EncounterDiagnosis(id, diagnosis.Code, diagnosis.Name, l.IsPrimary, l.IsConfirmed, l.Notes);
        }).ToList();
    }

    private async Task EnsureTemplateFilledAsync(Encounter encounter, CancellationToken cancellationToken)
    {
        if (encounter.TemplateId is not { } templateId)
        {
            return;
        }

        var fields = await db.ClinicalTemplates.IgnoreQueryFilters(QueryFilters.Deleted).Where(t => t.Id == templateId).Select(t => t.Fields).SingleAsync(cancellationToken);
        var values = encounter.TemplateValues is { } json ? TemplateFields.ParseValues(json) : [];
        var missing = TemplateFields.Parse(fields).SelectMany(s => s.Fields).Where(f => f.Required && string.IsNullOrWhiteSpace(values.GetValueOrDefault(f.Key))).Select(f => f.Label).ToList();
        if (missing.Count > 0)
        {
            throw ValidationFailedException.ForField("templateValues", $"Fill in before signing: {string.Join(", ", missing)}.");
        }
    }

    private async Task<EncounterDto> ToDtoAsync(Encounter e, CancellationToken cancellationToken) => new(
        e.Id, e.Number, e.PatientId, e.Patient.FullName, e.Patient.Code, e.DoctorId, e.Doctor.DisplayName, e.BranchId,
        await db.Branches.IgnoreQueryFilters(QueryFilters.Deleted).Where(b => b.Id == e.BranchId).Select(b => b.Name).SingleAsync(cancellationToken),
        e.AppointmentId, e.StartedAt, e.VisitDate, e.Status,
        e.ChiefComplaint, e.Symptoms, e.HistoryOfPresentIllness, e.PastHistory, e.Examination, e.Findings, e.Assessment, e.TreatmentPlan, e.Advice, e.DoctorNotes,
        e.FollowUpOn, e.TemplateId, e.TemplateValues,
        e.Diagnoses.OrderByDescending(d => d.IsPrimary).ThenBy(d => d.Id).Select(d => new DiagnosisLine(d.DiagnosisId, d.Code, d.Name, d.IsPrimary, d.IsConfirmed, d.Notes)).ToList(),
        e.Amendments.OrderBy(a => a.Id).Select(a => new AmendmentDto(a.Id, a.Section, a.Before, a.After, a.Reason, a.UserId == e.Doctor.UserId ? e.Doctor.DisplayName : a.UserName, a.At)).ToList(),
        e.SignedAt, e.ReleasedAt, e.CancelReason, RowVersions.Encode(e.RowVersion),
        e.Doctor.UserId is not null && e.Doctor.UserId == user.UserId,
        e.IsSigned ? e.Verify() : null);
}
