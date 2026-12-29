using MediCore.Domain.Common;

namespace MediCore.Domain.Clinical;

public enum LetterKind : byte { Referral = 1, General = 2 }

/// <summary>
/// A letter a doctor wrote about a patient — a referral above all (spec §12). It is finished when it
/// is written: what was sent is what is kept, and a mistake is withdrawn with a reason, not edited.
/// </summary>
[Audited(Module = "Letters")]
public class ClinicalLetter : AuditableEntity<int>, IBranchScoped
{
    private ClinicalLetter()
    {
    }

    public ClinicalLetter(int patientId, int doctorId, int branchId, int? encounterId, LetterKind kind, string recipient, string subject, string body, DateOnly writtenOn)
    {
        PatientId = patientId;
        DoctorId = doctorId;
        BranchId = branchId;
        EncounterId = encounterId;
        Kind = kind;
        Recipient = recipient.Trim();
        Subject = subject.Trim();
        Body = body.Trim();
        WrittenOn = writtenOn;
    }

    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? EncounterId { get; private set; }
    public LetterKind Kind { get; private set; }
    public string Recipient { get; private set; } = null!;
    public string Subject { get; private set; } = null!;
    public string Body { get; private set; } = null!;
    public DateOnly WrittenOn { get; private set; }
    public DateTime? WithdrawnAt { get; private set; }
    public string? WithdrawnReason { get; private set; }

    public void Withdraw(string reason, DateTime now)
    {
        if (WithdrawnAt is not null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This letter has already been withdrawn.");
        }

        WithdrawnAt = now;
        WithdrawnReason = reason.Trim();
    }
}
