using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Patients;

/// <summary>What every clinical service asks: who is this patient, which doctor am I, which branch — and noting who looked.</summary>
public sealed class RecordKeeper(IAppDbContext db, ICurrentUser user, BranchScope scope, TimeProvider time)
{
    public DateTime Now => time.GetUtcNow().UtcDateTime;

    public int UserId => user.UserId ?? throw new ForbiddenException("Sign in first.");

    public async Task RequirePatientAsync(int patientId, CancellationToken cancellationToken)
    {
        if (!await db.Patients.AnyAsync(p => p.Id == patientId, cancellationToken))
        {
            throw NotFoundException.For("Patient", patientId);
        }
    }

    /// <summary>The doctor the caller signs as; null for everyone else.</summary>
    public Task<Doctor?> MyDoctorAsync(CancellationToken cancellationToken) =>
        db.Doctors.SingleOrDefaultAsync(d => d.UserId == user.UserId && d.IsActive, cancellationToken);

    public async Task<Doctor> RequireDoctorAsync(int? doctorId, CancellationToken cancellationToken) =>
        (doctorId is { } id
            ? await db.Doctors.SingleOrDefaultAsync(d => d.Id == id && d.IsActive, cancellationToken)
            : await MyDoctorAsync(cancellationToken))
        ?? throw ValidationFailedException.ForField("doctorId", "Choose a doctor.");

    /// <summary>Only the doctor a record is written for signs or amends it (spec §2, §7).</summary>
    public async Task RequireOwnAsync(int doctorId, CancellationToken cancellationToken)
    {
        if ((await MyDoctorAsync(cancellationToken))?.Id != doctorId)
        {
            throw new ForbiddenException("Only the doctor this record belongs to may sign or change it.");
        }
    }

    /// <summary>The branch a new record is made at: the one asked for, or the caller's only one, or the default.</summary>
    public async Task<int> BranchAsync(int? requested, CancellationToken cancellationToken)
    {
        var branchId = requested
            ?? (scope is { AllBranches: false, BranchIds: [var only] }
                ? only
                : await db.Branches.Where(b => b.IsDefault).Select(b => b.Id).SingleAsync(cancellationToken));
        scope.Require(branchId);
        if (!await db.Branches.AnyAsync(b => b.Id == branchId && b.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("branchId", "The selected branch does not exist or is inactive.");
        }

        return branchId;
    }

    /// <summary>A visit a new record hangs from must be the same patient's, and one the caller may see.</summary>
    public async Task<Encounter?> VisitAsync(int? encounterId, int patientId, CancellationToken cancellationToken)
    {
        if (encounterId is not { } id)
        {
            return null;
        }

        var visit = await db.Encounters.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Consultation", id);
        return visit.PatientId == patientId ? visit : throw ValidationFailedException.ForField("encounterId", "That consultation is another patient's.");
    }

    /// <summary>Stages a line in the record-access log; the caller's next save writes it.</summary>
    public void Note(int patientId, string action, string resource, long? id = null, int? branchId = null, string? reason = null) =>
        db.RecordAccesses.Add(new RecordAccess(
            Now, user.UserId, user.UserName, patientId, action, resource, id?.ToString(System.Globalization.CultureInfo.InvariantCulture), branchId, reason, user.IpAddress));

    /// <summary>Notes that a record was opened, and saves.</summary>
    public async Task OpenedAsync(int patientId, string resource, long? id, int? branchId, CancellationToken cancellationToken)
    {
        Note(patientId, AccessActions.Viewed, resource, id, branchId);
        await db.SaveChangesAsync(cancellationToken);
    }
}
