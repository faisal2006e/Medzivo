using MediCore.Domain.Common;

namespace MediCore.Application.Common.Abstractions;

public sealed record EmergencyGrant(int PatientId, DateTime ExpiresAt);

/// <summary>
/// Which clinical records this scope may read: those of the branches it works at, and those of a
/// patient it was let into. The database context filters every <see cref="IBranchScoped"/> entity by
/// it. It starts closed: a scope nobody opened sees no clinical record at all.
/// </summary>
public sealed class BranchScope
{
    public bool AllBranches { get; private set; }

    public IReadOnlyList<int> BranchIds { get; private set; } = [];

    /// <summary>Patients open whatever the branch: emergency access, or the portal's own patient.</summary>
    public IReadOnlyList<int> PatientIds { get; private set; } = [];

    public void Load(UserSessionState session, DateTime utcNow)
    {
        AllBranches = session.AllBranches;
        BranchIds = session.BranchIds;
        PatientIds = session.Emergencies.Where(g => g.ExpiresAt > utcNow).Select(g => g.PatientId).ToList();
    }

    /// <summary>For work done for the whole clinic and shown to nobody: seeding, usage counts, jobs.</summary>
    public void OpenAll() => AllBranches = true;

    /// <summary>For the patient portal: this patient, and nobody else.</summary>
    public void OpenPatient(int patientId)
    {
        AllBranches = false;
        BranchIds = [];
        PatientIds = [patientId];
    }

    public bool Includes(int branchId) => AllBranches || BranchIds.Contains(branchId);

    /// <summary>Refuses to write a record at a branch the caller does not work at.</summary>
    public void Require(int branchId)
    {
        if (!Includes(branchId))
        {
            throw new ForbiddenException("You do not work at this branch.");
        }
    }
}
