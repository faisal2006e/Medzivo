using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Domain.Common;

namespace MediCore.Domain.Clinical;

public enum AppointmentStatus : byte { Scheduled = 1, CheckedIn = 2, InConsultation = 3, Completed = 4, Cancelled = 5, NoShow = 6 }

[Audited(Module = "Appointments")]
public class Appointment : AuditableEntity<int>, IBranchScoped
{
    private Appointment()
    {
    }

    public Appointment(string number, int patientId, int doctorId, int branchId, DateTime startsAt, int minutes, string? reason)
    {
        Number = number;
        PatientId = patientId;
        Status = AppointmentStatus.Scheduled;
        Reschedule(doctorId, branchId, startsAt, minutes, reason);
    }

    public string Number { get; private set; } = null!;
    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int BranchId { get; private set; }
    public DateTime StartsAt { get; private set; }
    public DateTime EndsAt { get; private set; }
    public string? Reason { get; private set; }
    public AppointmentStatus Status { get; private set; }
    public DateTime? CheckedInAt { get; private set; }
    public string? CancelReason { get; private set; }

    public bool IsOpen => Status is AppointmentStatus.Scheduled or AppointmentStatus.CheckedIn;

    public void Reschedule(int doctorId, int branchId, DateTime startsAt, int minutes, string? reason)
    {
        if (Status != AppointmentStatus.Scheduled)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "Only an appointment that has not started can be moved.");
        }

        DoctorId = doctorId;
        BranchId = branchId;
        StartsAt = startsAt;
        EndsAt = startsAt.AddMinutes(minutes);
        Reason = Text.Clean(reason);
    }

    public void CheckIn(DateTime now)
    {
        Require(Status == AppointmentStatus.Scheduled, "Only a scheduled appointment can be checked in.");
        Status = AppointmentStatus.CheckedIn;
        CheckedInAt = now;
    }

    public void Begin()
    {
        Require(IsOpen, "This appointment is not waiting for a consultation.");
        Status = AppointmentStatus.InConsultation;
    }

    public void Complete() => Status = AppointmentStatus.Completed;

    /// <summary>Its consultation was cancelled: the patient is waiting again.</summary>
    public void Reopen() => Status = AppointmentStatus.CheckedIn;

    public void Cancel(string? reason, bool noShow)
    {
        Require(IsOpen, "Only an appointment that has not started can be cancelled.");
        Status = noShow ? AppointmentStatus.NoShow : AppointmentStatus.Cancelled;
        CancelReason = Text.Clean(reason);
    }

    private static void Require(bool ok, string message)
    {
        if (!ok)
        {
            throw new ConflictException(ErrorCodes.InvalidState, message);
        }
    }
}

public enum EncounterStatus : byte { Draft = 1, InProgress = 2, PendingReview = 3, Signed = 4, Amended = 5, Cancelled = 6 }

/// <summary>What a doctor writes, section by section (spec §4.2).</summary>
public sealed record EncounterNotes(
    string? ChiefComplaint,
    string? Symptoms,
    string? HistoryOfPresentIllness,
    string? PastHistory,
    string? Examination,
    string? Findings,
    string? Assessment,
    string? TreatmentPlan,
    string? Advice,
    string? DoctorNotes,
    DateOnly? FollowUpOn,
    int? TemplateId,
    string? TemplateValues);

/// <summary>
/// One consultation. Once signed its words are fixed: a correction is an <see cref="EncounterAmendment"/>
/// that keeps what was there before (spec §4.3), and a database trigger refuses anything else.
/// </summary>
[Audited(Module = "Consultations")]
public class Encounter : AuditableEntity<int>, IBranchScoped, IHasRowVersion
{
    /// <summary>The sections an amendment may correct.</summary>
    public static readonly IReadOnlyList<string> Sections =
        ["chiefComplaint", "symptoms", "historyOfPresentIllness", "pastHistory", "examination", "findings", "assessment", "treatmentPlan", "advice"];

    private readonly List<EncounterDiagnosis> _diagnoses = [];
    private readonly List<EncounterAmendment> _amendments = [];

    private Encounter()
    {
    }

    public Encounter(string number, int patientId, int doctorId, int branchId, int? appointmentId, DateTime now, DateOnly visitDate)
    {
        Number = number;
        PatientId = patientId;
        DoctorId = doctorId;
        BranchId = branchId;
        AppointmentId = appointmentId;
        StartedAt = now;
        VisitDate = visitDate;
        Status = EncounterStatus.Draft;
    }

    public string Number { get; private set; } = null!;
    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? AppointmentId { get; private set; }
    public DateTime StartedAt { get; private set; }

    /// <summary>The day it was, by the clinic's own calendar.</summary>
    public DateOnly VisitDate { get; private set; }
    public EncounterStatus Status { get; private set; }

    public string? ChiefComplaint { get; private set; }
    public string? Symptoms { get; private set; }
    public string? HistoryOfPresentIllness { get; private set; }
    public string? PastHistory { get; private set; }
    public string? Examination { get; private set; }
    public string? Findings { get; private set; }
    public string? Assessment { get; private set; }
    public string? TreatmentPlan { get; private set; }
    public string? Advice { get; private set; }

    /// <summary>For the clinical team: never printed and never released to the patient.</summary>
    public string? DoctorNotes { get; private set; }
    public DateOnly? FollowUpOn { get; private set; }
    public int? TemplateId { get; private set; }
    public string? TemplateValues { get; private set; }

    public DateTime? SignedAt { get; private set; }
    public int? SignedBy { get; private set; }

    /// <summary>SHA-256 of what was signed, so that a changed record can be told from the one the doctor saw.</summary>
    public string? SignatureHash { get; private set; }
    public DateTime? ReleasedAt { get; private set; }
    public string? CancelReason { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public IReadOnlyList<EncounterDiagnosis> Diagnoses => _diagnoses;
    public IReadOnlyList<EncounterAmendment> Amendments => _amendments;

    public bool IsSigned => Status is EncounterStatus.Signed or EncounterStatus.Amended;

    public bool IsEditable => Status is EncounterStatus.Draft or EncounterStatus.InProgress or EncounterStatus.PendingReview;

    public void Write(EncounterNotes n)
    {
        EnsureEditable();
        ChiefComplaint = Text.Clean(n.ChiefComplaint);
        Symptoms = Text.Clean(n.Symptoms);
        HistoryOfPresentIllness = Text.Clean(n.HistoryOfPresentIllness);
        PastHistory = Text.Clean(n.PastHistory);
        Examination = Text.Clean(n.Examination);
        Findings = Text.Clean(n.Findings);
        Assessment = Text.Clean(n.Assessment);
        TreatmentPlan = Text.Clean(n.TreatmentPlan);
        Advice = Text.Clean(n.Advice);
        DoctorNotes = Text.Clean(n.DoctorNotes);
        FollowUpOn = n.FollowUpOn;
        TemplateId = n.TemplateId;
        TemplateValues = Text.Clean(n.TemplateValues);
        if (Status == EncounterStatus.Draft)
        {
            Status = EncounterStatus.InProgress;
        }
    }

    public void SetDiagnoses(IEnumerable<EncounterDiagnosis> diagnoses)
    {
        EnsureEditable();
        var list = diagnoses.ToList();
        if (list.Count(d => d.IsPrimary) > 1)
        {
            throw ValidationFailedException.ForField("diagnoses", "Only one diagnosis can be the primary one.");
        }

        _diagnoses.Clear();
        _diagnoses.AddRange(list);
    }

    public void SubmitForReview()
    {
        EnsureEditable();
        Status = EncounterStatus.PendingReview;
    }

    public void Sign(int userId, DateTime now)
    {
        EnsureEditable();
        if (ChiefComplaint is null)
        {
            throw ValidationFailedException.ForField("chiefComplaint", "Write the chief complaint before signing.");
        }

        if (_diagnoses.Count == 0 && Assessment is null)
        {
            throw ValidationFailedException.ForField("assessment", "Add a diagnosis or write an assessment before signing.");
        }

        Status = EncounterStatus.Signed;
        SignedAt = now;
        SignedBy = userId;
        SignatureHash = Fingerprint();
    }

    /// <summary>Corrects one section of a signed record, keeping what it said before and why it changed.</summary>
    public void Amend(string section, string? text, string reason, int userId, string userName, DateTime now)
    {
        if (!IsSigned)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "Only a signed consultation is amended; an open one is simply edited.");
        }

        var next = Text.Clean(text);
        var previous = Get(section);
        if (string.Equals(previous, next, StringComparison.Ordinal))
        {
            throw ValidationFailedException.ForField("text", "Nothing has changed.");
        }

        Set(section, next);
        Status = EncounterStatus.Amended;
        _amendments.Add(new EncounterAmendment(section, previous, next, reason.Trim(), userId, userName, now));
        SignatureHash = Fingerprint();
    }

    public void Release(DateTime now)
    {
        if (!IsSigned)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "Sign the consultation before releasing it to the patient.");
        }

        ReleasedAt ??= now;
    }

    public void Withhold() => ReleasedAt = null;

    public void Cancel(string reason)
    {
        EnsureEditable();
        Status = EncounterStatus.Cancelled;
        CancelReason = reason.Trim();
    }

    /// <summary>Whether what is stored is still what was signed.</summary>
    public bool Verify() => SignatureHash is not null && string.Equals(SignatureHash, Fingerprint(), StringComparison.Ordinal);

    private void EnsureEditable()
    {
        if (!IsEditable)
        {
            throw new ConflictException(
                ErrorCodes.InvalidState,
                IsSigned ? "This consultation is signed. Correct it with an amendment." : "This consultation was cancelled.");
        }
    }

    private string Fingerprint()
    {
        // Lengths go in with the text, so words cannot slide from one section to the next unnoticed.
        var text = new StringBuilder();
        void Add(string? value) => text.Append(value?.Length.ToString(CultureInfo.InvariantCulture) ?? "-").Append(':').Append(value).Append('\n');
        Add(Number);
        Add(PatientId.ToString(CultureInfo.InvariantCulture));
        Add(DoctorId.ToString(CultureInfo.InvariantCulture));
        foreach (var section in Sections)
        {
            Add(Get(section));
        }

        Add(FollowUpOn?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        Add(TemplateValues);
        foreach (var d in _diagnoses.OrderBy(d => d.Code, StringComparer.Ordinal).ThenBy(d => d.Name, StringComparer.Ordinal))
        {
            Add($"{d.Code}|{d.Name}|{d.IsPrimary}|{d.IsConfirmed}|{d.Notes}");
        }

        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString())));
    }

    private string? Get(string section) => section switch
    {
        "chiefComplaint" => ChiefComplaint,
        "symptoms" => Symptoms,
        "historyOfPresentIllness" => HistoryOfPresentIllness,
        "pastHistory" => PastHistory,
        "examination" => Examination,
        "findings" => Findings,
        "assessment" => Assessment,
        "treatmentPlan" => TreatmentPlan,
        "advice" => Advice,
        _ => throw ValidationFailedException.ForField("section", "That is not a section of a consultation."),
    };

    private void Set(string section, string? text)
    {
        switch (section)
        {
            case "chiefComplaint": ChiefComplaint = text; break;
            case "symptoms": Symptoms = text; break;
            case "historyOfPresentIllness": HistoryOfPresentIllness = text; break;
            case "pastHistory": PastHistory = text; break;
            case "examination": Examination = text; break;
            case "findings": Findings = text; break;
            case "assessment": Assessment = text; break;
            case "treatmentPlan": TreatmentPlan = text; break;
            case "advice": Advice = text; break;
        }
    }
}

/// <summary>A diagnosis as it was made: the catalogue's words are copied, so a later edit of the catalogue changes no record.</summary>
public class EncounterDiagnosis : Entity<int>
{
    private EncounterDiagnosis()
    {
    }

    public EncounterDiagnosis(int? diagnosisId, string? code, string name, bool isPrimary, bool isConfirmed, string? notes)
    {
        DiagnosisId = diagnosisId;
        Code = Text.Clean(code);
        Name = name.Trim();
        IsPrimary = isPrimary;
        IsConfirmed = isConfirmed;
        Notes = Text.Clean(notes);
    }

    public int EncounterId { get; private set; }
    public int? DiagnosisId { get; private set; }
    public string? Code { get; private set; }
    public string Name { get; private set; } = null!;
    public bool IsPrimary { get; private set; }

    /// <summary>False: provisional.</summary>
    public bool IsConfirmed { get; private set; }
    public string? Notes { get; private set; }
}

/// <summary>A correction to a signed consultation (spec §17, RecordAmendment). Append-only, in the database too.</summary>
public class EncounterAmendment : Entity<int>
{
    private EncounterAmendment()
    {
    }

    public EncounterAmendment(string section, string? before, string? after, string reason, int userId, string userName, DateTime at)
    {
        Section = section;
        Before = before;
        After = after;
        Reason = reason;
        UserId = userId;
        UserName = userName;
        At = at;
    }

    public int EncounterId { get; private set; }
    public string Section { get; private set; } = null!;
    public string? Before { get; private set; }
    public string? After { get; private set; }
    public string Reason { get; private set; } = null!;
    public int UserId { get; private set; }
    public string UserName { get; private set; } = null!;
    public DateTime At { get; private set; }
}

public sealed record VitalReadings(
    int? Systolic, int? Diastolic, int? Pulse, decimal? TemperatureC, int? RespiratoryRate, int? Spo2,
    decimal? WeightKg, decimal? HeightCm, decimal? GlucoseMgDl, int? PainScore);

/// <summary>
/// One set of measurements (spec §5), kept in one unit each and never interpreted. A mistake is
/// struck out with a reason; the numbers stay.
/// </summary>
[Audited(Module = "Vitals")]
public class VitalSet : AuditableEntity<int>, IBranchScoped
{
    private VitalSet()
    {
    }

    public VitalSet(int patientId, int branchId, int? encounterId, DateTime measuredAt, VitalReadings r, string? notes)
    {
        PatientId = patientId;
        BranchId = branchId;
        EncounterId = encounterId;
        MeasuredAt = measuredAt;
        Systolic = r.Systolic;
        Diastolic = r.Diastolic;
        Pulse = r.Pulse;
        TemperatureC = r.TemperatureC;
        RespiratoryRate = r.RespiratoryRate;
        Spo2 = r.Spo2;
        WeightKg = r.WeightKg;
        HeightCm = r.HeightCm;
        GlucoseMgDl = r.GlucoseMgDl;
        PainScore = r.PainScore;
        Bmi = BmiOf(r.WeightKg, r.HeightCm);
        Notes = Text.Clean(notes);
    }

    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? EncounterId { get; private set; }
    public DateTime MeasuredAt { get; private set; }
    public int? Systolic { get; private set; }
    public int? Diastolic { get; private set; }
    public int? Pulse { get; private set; }
    public decimal? TemperatureC { get; private set; }
    public int? RespiratoryRate { get; private set; }
    public int? Spo2 { get; private set; }
    public decimal? WeightKg { get; private set; }
    public decimal? HeightCm { get; private set; }
    public decimal? Bmi { get; private set; }
    public decimal? GlucoseMgDl { get; private set; }
    public int? PainScore { get; private set; }
    public string? Notes { get; private set; }
    public DateTime? VoidedAt { get; private set; }
    public string? VoidReason { get; private set; }

    public static decimal? BmiOf(decimal? weightKg, decimal? heightCm) =>
        weightKg is { } w && heightCm is > 0 and { } h ? decimal.Round(w / (h / 100m * (h / 100m)), 1, MidpointRounding.AwayFromZero) : null;

    public void Void(string reason, DateTime now)
    {
        if (VoidedAt is not null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "These readings have already been struck out.");
        }

        VoidedAt = now;
        VoidReason = reason.Trim();
    }
}

public enum FollowUpStatus : byte { Planned = 1, Booked = 2, Completed = 3, Cancelled = 4 }

[Audited(Module = "Follow-ups")]
public class FollowUp : AuditableEntity<int>, IBranchScoped
{
    private FollowUp()
    {
    }

    public FollowUp(int patientId, int branchId, int doctorId, int? encounterId, DateOnly dueOn, string? goals, string? instructions)
    {
        PatientId = patientId;
        BranchId = branchId;
        DoctorId = doctorId;
        EncounterId = encounterId;
        Status = FollowUpStatus.Planned;
        Update(dueOn, goals, instructions);
    }

    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int? EncounterId { get; private set; }
    public int? AppointmentId { get; private set; }
    public DateOnly DueOn { get; private set; }

    /// <summary>The care plan: what is being worked towards.</summary>
    public string? Goals { get; private set; }
    public string? Instructions { get; private set; }
    public FollowUpStatus Status { get; private set; }
    public string? Outcome { get; private set; }

    public void Update(DateOnly dueOn, string? goals, string? instructions)
    {
        if (Status is FollowUpStatus.Completed or FollowUpStatus.Cancelled)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This follow-up is closed.");
        }

        DueOn = dueOn;
        Goals = Text.Clean(goals);
        Instructions = Text.Clean(instructions);
    }

    public void Book(int appointmentId)
    {
        if (Status != FollowUpStatus.Planned)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This follow-up already has an appointment, or is closed.");
        }

        AppointmentId = appointmentId;
        Status = FollowUpStatus.Booked;
    }

    public void Close(bool completed, string? outcome)
    {
        Status = completed ? FollowUpStatus.Completed : FollowUpStatus.Cancelled;
        Outcome = Text.Clean(outcome);
    }
}
