using MediCore.Domain.Common;

namespace MediCore.Domain.Clinical;

public enum PrescriptionStatus : byte { Draft = 1, Signed = 2, Dispensed = 3, Cancelled = 4 }

public enum MealTiming : byte { Any = 0, BeforeMeal = 1, WithMeal = 2, AfterMeal = 3, EmptyStomach = 4 }

/// <summary>A draft until its doctor signs it (spec §7): nothing here ever signs one by itself.</summary>
[Audited(Module = "Prescriptions")]
public class Prescription : AuditableEntity<int>, IBranchScoped, IHasRowVersion
{
    private readonly List<PrescriptionItem> _items = [];

    private Prescription()
    {
    }

    public Prescription(string number, int patientId, int doctorId, int branchId, int? encounterId, DateOnly issuedOn)
    {
        Number = number;
        PatientId = patientId;
        DoctorId = doctorId;
        BranchId = branchId;
        EncounterId = encounterId;
        IssuedOn = issuedOn;
        Status = PrescriptionStatus.Draft;
    }

    public string Number { get; private set; } = null!;
    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? EncounterId { get; private set; }
    public DateOnly IssuedOn { get; private set; }
    public PrescriptionStatus Status { get; private set; }
    public string? Notes { get; private set; }

    /// <summary>The same advice in Urdu, line for line with <see cref="Notes"/>; a line without any is blank.</summary>
    public string? NotesUrdu { get; private set; }
    public DateTime? SignedAt { get; private set; }
    public int? SignedBy { get; private set; }
    public DateTime? ReleasedAt { get; private set; }
    public DateTime? DispensedAt { get; private set; }
    public string? CancelReason { get; private set; }

    /// <summary>Why a medicine the patient is recorded as allergic to was prescribed all the same.</summary>
    public string? AllergyOverride { get; private set; }
    public byte[] RowVersion { get; private set; } = [];
    public IReadOnlyList<PrescriptionItem> Items => _items;

    public void Write(string? notes, string? notesUrdu, IEnumerable<PrescriptionItem> items)
    {
        Require(Status == PrescriptionStatus.Draft, "A signed prescription is not edited. Cancel it and write another.");
        (Notes, NotesUrdu) = Pair(notes, notesUrdu);
        _items.Clear();
        _items.AddRange(items);
    }

    /// <summary>The two languages are read side by side, so their lines are kept in step.</summary>
    private static (string?, string?) Pair(string? notes, string? urdu)
    {
        if (string.IsNullOrWhiteSpace(urdu))
        {
            return (Text.Clean(notes), null);
        }

        var (left, right) = (Lines(notes), Lines(urdu));
        var rows = Enumerable.Range(0, Math.Max(left.Length, right.Length))
            .Select(i => (English: left.ElementAtOrDefault(i)?.Trim() ?? "", Urdu: right.ElementAtOrDefault(i)?.Trim() ?? ""))
            .Where(r => r.English.Length > 0 || r.Urdu.Length > 0).ToList();
        if (rows.Exists(r => r.English.Length == 0))
        {
            throw ValidationFailedException.ForField("notesUrdu", "Each line of Urdu advice goes with a line in English.");
        }

        return (string.Join('\n', rows.Select(r => r.English)), string.Join('\n', rows.Select(r => r.Urdu)));

        static string[] Lines(string? text) => (text ?? "").ReplaceLineEndings("\n").Split('\n');
    }

    /// <summary>
    /// What a signature needs: at least one medicine, and for each some word on how it is taken. A
    /// cream may have no dose and an injection no frequency, so any one of the three will do.
    /// </summary>
    public void EnsureCanSign()
    {
        Require(Status == PrescriptionStatus.Draft, "This prescription is already signed or was cancelled.");
        if (_items.Count == 0)
        {
            throw ValidationFailedException.ForField("items", "Add at least one medicine before signing.");
        }

        var bare = _items.FindIndex(i => string.IsNullOrWhiteSpace(i.Dose) && string.IsNullOrWhiteSpace(i.Frequency) && string.IsNullOrWhiteSpace(i.Instructions));
        if (bare >= 0)
        {
            throw ValidationFailedException.ForField($"items[{bare}]", $"Say how {_items[bare].MedicineName} is taken: a dose, how often, or instructions.");
        }
    }

    public void Sign(int userId, DateTime now, string? allergyOverride)
    {
        EnsureCanSign();
        AllergyOverride = Text.Clean(allergyOverride);
        Status = PrescriptionStatus.Signed;
        SignedAt = now;
        SignedBy = userId;
    }

    public void Dispense(DateTime now)
    {
        Require(Status == PrescriptionStatus.Signed, "Only a signed prescription can be dispensed.");
        Status = PrescriptionStatus.Dispensed;
        DispensedAt = now;
    }

    public void Release(DateTime now)
    {
        Require(Status is PrescriptionStatus.Signed or PrescriptionStatus.Dispensed, "Sign the prescription before releasing it to the patient.");
        ReleasedAt ??= now;
    }

    public void Withhold() => ReleasedAt = null;

    public void Cancel(string reason)
    {
        Require(Status is PrescriptionStatus.Draft or PrescriptionStatus.Signed, "This prescription has been dispensed or cancelled.");
        Status = PrescriptionStatus.Cancelled;
        CancelReason = reason.Trim();
        ReleasedAt = null;
    }

    private static void Require(bool ok, string message)
    {
        if (!ok)
        {
            throw new ConflictException(ErrorCodes.InvalidState, message);
        }
    }
}

public sealed record PrescriptionLine(
    int? MedicineId, string MedicineName, string? GenericName, string? Strength, string? Form, string? Dose, string? Route,
    string? Frequency, string? Duration, string? Quantity, MealTiming Meal, string? Instructions, string? InstructionsUrdu = null);

public class PrescriptionItem : Entity<int>
{
    private PrescriptionItem()
    {
    }

    public PrescriptionItem(int position, PrescriptionLine l)
    {
        Position = position;
        MedicineId = l.MedicineId;
        MedicineName = l.MedicineName.Trim();
        GenericName = Text.Clean(l.GenericName);
        Strength = Text.Clean(l.Strength);
        Form = Text.Clean(l.Form);
        Dose = Text.Clean(l.Dose);
        Route = Text.Clean(l.Route);
        Frequency = Text.Clean(l.Frequency);
        Duration = Text.Clean(l.Duration);
        Quantity = Text.Clean(l.Quantity);
        Meal = l.Meal;
        Instructions = Text.Clean(l.Instructions);
        InstructionsUrdu = Text.Clean(l.InstructionsUrdu);
    }

    public int PrescriptionId { get; private set; }
    public int Position { get; private set; }
    public int? MedicineId { get; private set; }
    public string MedicineName { get; private set; } = null!;
    public string? GenericName { get; private set; }
    public string? Strength { get; private set; }
    public string? Form { get; private set; }
    public string? Dose { get; private set; }
    public string? Route { get; private set; }
    public string? Frequency { get; private set; }
    public string? Duration { get; private set; }
    public string? Quantity { get; private set; }
    public MealTiming Meal { get; private set; }
    public string? Instructions { get; private set; }

    /// <summary>How it is taken, in Urdu, as the doctor saw it when signing.</summary>
    public string? InstructionsUrdu { get; private set; }

    public PrescriptionLine ToLine() =>
        new(MedicineId, MedicineName, GenericName, Strength, Form, Dose, Route, Frequency, Duration, Quantity, Meal, Instructions, InstructionsUrdu);
}

public enum LabOrderStatus : byte
{
    Requested = 1, Scheduled = 2, SampleCollected = 3, InProgress = 4, ResultEntered = 5, Verified = 6, Released = 7, Cancelled = 8,
}

/// <summary>Tests asked for and what they found (spec §8). Whoever entered a result may not be the one who verifies it.</summary>
[Audited(Module = "Laboratory")]
public class LabOrder : AuditableEntity<int>, IBranchScoped, IHasRowVersion
{
    private readonly List<LabOrderItem> _items = [];

    private LabOrder()
    {
    }

    public LabOrder(string number, int patientId, int doctorId, int branchId, int? encounterId, string? laboratory, bool urgent, string? notes, DateTime? scheduledFor, DateTime now, IEnumerable<LabOrderItem> items)
    {
        Number = number;
        PatientId = patientId;
        DoctorId = doctorId;
        BranchId = branchId;
        EncounterId = encounterId;
        Laboratory = Text.Clean(laboratory);
        IsUrgent = urgent;
        Notes = Text.Clean(notes);
        ScheduledFor = scheduledFor;
        RequestedAt = now;
        Status = scheduledFor is null ? LabOrderStatus.Requested : LabOrderStatus.Scheduled;
        _items.AddRange(items);
        if (_items.Count == 0)
        {
            throw ValidationFailedException.ForField("testIds", "Choose at least one test.");
        }
    }

    public string Number { get; private set; } = null!;
    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int DoctorId { get; private set; }
    public Doctor Doctor { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? EncounterId { get; private set; }

    /// <summary>The outside laboratory it goes to; null is the clinic's own.</summary>
    public string? Laboratory { get; private set; }
    public bool IsUrgent { get; private set; }
    public string? Notes { get; private set; }
    public LabOrderStatus Status { get; private set; }
    public DateTime RequestedAt { get; private set; }
    public DateTime? ScheduledFor { get; private set; }
    public DateTime? CollectedAt { get; private set; }
    public int? CollectedBy { get; private set; }
    public string? SampleInfo { get; private set; }
    public DateTime? EnteredAt { get; private set; }
    public int? EnteredBy { get; private set; }
    public DateTime? VerifiedAt { get; private set; }
    public int? VerifiedBy { get; private set; }
    public DateTime? ReleasedAt { get; private set; }

    /// <summary>When the doctor who asked opened the verified results: until then they are told they are ready.</summary>
    public DateTime? SeenAt { get; private set; }
    public string? CancelReason { get; private set; }
    public byte[] RowVersion { get; private set; } = [];
    public IReadOnlyList<LabOrderItem> Items => _items;

    public void Collect(string? sampleInfo, int userId, DateTime now)
    {
        Require(Status is LabOrderStatus.Requested or LabOrderStatus.Scheduled, "The sample for this order has already been taken.");
        SampleInfo = Text.Clean(sampleInfo);
        CollectedAt = now;
        CollectedBy = userId;
        Status = LabOrderStatus.SampleCollected;
    }

    public void Start()
    {
        Require(Status == LabOrderStatus.SampleCollected, "Collect the sample first.");
        Status = LabOrderStatus.InProgress;
    }

    public void EnterResults(IReadOnlyDictionary<int, (string? Value, string? Notes)> results, int userId, DateTime now)
    {
        Require(
            Status is LabOrderStatus.SampleCollected or LabOrderStatus.InProgress or LabOrderStatus.ResultEntered,
            Status < LabOrderStatus.SampleCollected ? "Collect the sample first." : "Verified results are not changed.");
        foreach (var item in _items)
        {
            if (results.TryGetValue(item.Id, out var result))
            {
                item.SetResult(result.Value, result.Notes);
            }
        }

        EnteredAt = now;
        EnteredBy = userId;
        Status = _items.All(i => i.Result is not null) ? LabOrderStatus.ResultEntered : LabOrderStatus.InProgress;
    }

    public void Verify(int userId, DateTime now)
    {
        Require(Status == LabOrderStatus.ResultEntered, "Enter a result for every test before verifying.");
        if (EnteredBy == userId)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "Somebody other than the person who entered these results must verify them.");
        }

        VerifiedAt = now;
        VerifiedBy = userId;
        Status = LabOrderStatus.Verified;
    }

    /// <summary>Sends unverified results back to the bench.</summary>
    public void Reject()
    {
        Require(Status == LabOrderStatus.ResultEntered, "There are no results waiting to be verified.");
        Status = LabOrderStatus.InProgress;
    }

    public void Release(DateTime now)
    {
        Require(Status == LabOrderStatus.Verified, "Only verified results are released to the patient.");
        ReleasedAt = now;
        Status = LabOrderStatus.Released;
    }

    public void MarkSeen(DateTime now) => SeenAt ??= now;

    public void Cancel(string reason)
    {
        Require(Status < LabOrderStatus.Verified, "Verified results cannot be cancelled.");
        Status = LabOrderStatus.Cancelled;
        CancelReason = reason.Trim();
    }

    private static void Require(bool ok, string message)
    {
        if (!ok)
        {
            throw new ConflictException(ErrorCodes.InvalidState, message);
        }
    }
}

/// <summary>A test on an order, with the range as it stood when it was asked for.</summary>
[Audited(Module = "Laboratory")]
public class LabOrderItem : Entity<int>
{
    private LabOrderItem()
    {
    }

    public LabOrderItem(LabTest test)
    {
        LabTestId = test.Id;
        TestCode = test.Code;
        TestName = test.Name;
        Unit = test.Unit;
        RangeLow = test.RangeLow;
        RangeHigh = test.RangeHigh;
        RangeText = test.RangeText;
    }

    public int LabOrderId { get; private set; }
    public int LabTestId { get; private set; }
    public string TestCode { get; private set; } = null!;
    public string TestName { get; private set; } = null!;
    public string? Unit { get; private set; }
    public decimal? RangeLow { get; private set; }
    public decimal? RangeHigh { get; private set; }
    public string? RangeText { get; private set; }
    public string? Result { get; private set; }
    public string? ResultNotes { get; private set; }

    /// <summary>"low", "high" or null: where a number sits against its range. Never a diagnosis.</summary>
    public string? Flag { get; private set; }

    public void SetResult(string? value, string? notes)
    {
        Result = Text.Clean(value);
        ResultNotes = Text.Clean(notes);
        Flag = decimal.TryParse(Result, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var number)
            ? number < RangeLow ? "low" : number > RangeHigh ? "high" : null
            : null;
    }
}

public enum DocumentType : byte
{
    MedicalReport = 1, LabReport = 2, XRay = 3, Ultrasound = 4, Imaging = 5, Referral = 6, Discharge = 7, Consent = 8, Other = 9,
}

/// <summary>Clinical: the care team. Restricted: only those who may open restricted documents.</summary>
public enum DocumentAccess : byte { Clinical = 1, Restricted = 2 }

/// <summary>An uploaded file about a patient. The bytes are in private storage; only an authorised, short-lived link reads them.</summary>
[Audited(Module = "Documents")]
public class ClinicalDocument : AuditableEntity<int>, ISoftDelete, IBranchScoped
{
    private ClinicalDocument()
    {
    }

    public ClinicalDocument(int patientId, int branchId, int? encounterId, int? labOrderId, string fileReference, string fileName, string contentType, long size, string sha256)
    {
        PatientId = patientId;
        BranchId = branchId;
        EncounterId = encounterId;
        LabOrderId = labOrderId;
        FileReference = fileReference;
        FileName = fileName;
        ContentType = contentType;
        Size = size;
        Sha256 = sha256;
    }

    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public int BranchId { get; private set; }
    public int? EncounterId { get; private set; }
    public int? LabOrderId { get; private set; }
    public string Title { get; private set; } = null!;
    public DocumentType Type { get; private set; }
    public DocumentAccess Access { get; private set; }
    public string FileReference { get; private set; } = null!;
    public string FileName { get; private set; } = null!;
    public string ContentType { get; private set; } = null!;
    public long Size { get; private set; }
    public string Sha256 { get; private set; } = null!;
    public DateTime? VerifiedAt { get; private set; }
    public int? VerifiedBy { get; private set; }
    public DateTime? ReleasedAt { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Describe(string title, DocumentType type, DocumentAccess access)
    {
        Title = title.Trim();
        Type = type;
        Access = access;
        if (access == DocumentAccess.Restricted)
        {
            ReleasedAt = null;
        }
    }

    public void Verify(int userId, DateTime now)
    {
        VerifiedAt = now;
        VerifiedBy = userId;
    }

    public void SetReleased(bool released, DateTime now)
    {
        if (released && Access == DocumentAccess.Restricted)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "A restricted document is not released to the patient. Change its access first.");
        }

        ReleasedAt = released ? ReleasedAt ?? now : null;
    }
}

public static class AccessActions
{
    public const string Viewed = "viewed";
    public const string Printed = "printed";
    public const string Downloaded = "downloaded";
    public const string Exported = "exported";
    public const string Emergency = "emergency";
    public const string PortalViewed = "portalViewed";
}

/// <summary>Who opened whose record (spec §15). Append-only: the database refuses to change or remove a row.</summary>
public class RecordAccess : Entity<long>
{
    private RecordAccess()
    {
    }

    public RecordAccess(DateTime at, int? userId, string? userName, int patientId, string action, string resource, string? resourceId, int? branchId, string? reason, string? ipAddress)
    {
        At = at;
        UserId = userId;
        UserName = userName;
        PatientId = patientId;
        Action = action;
        Resource = resource;
        ResourceId = resourceId;
        BranchId = branchId;
        Reason = reason;
        IpAddress = ipAddress;
    }

    public DateTime At { get; private set; }
    public int? UserId { get; private set; }
    public string? UserName { get; private set; }
    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public string Action { get; private set; } = null!;
    public string Resource { get; private set; } = null!;
    public string? ResourceId { get; private set; }
    public int? BranchId { get; private set; }
    public string? Reason { get; private set; }
    public string? IpAddress { get; private set; }
}

/// <summary>A user let into one patient's records at every branch, for an hour, for a reason they wrote down.</summary>
[Audited(Module = "Emergency access")]
public class EmergencyAccess : Entity<int>
{
    public static readonly TimeSpan Lasts = TimeSpan.FromHours(1);

    private EmergencyAccess()
    {
    }

    public EmergencyAccess(int userId, int patientId, string reason, DateTime now)
    {
        UserId = userId;
        PatientId = patientId;
        Reason = reason.Trim();
        StartedAt = now;
        ExpiresAt = now + Lasts;
    }

    public int UserId { get; private set; }
    public int PatientId { get; private set; }
    public string Reason { get; private set; } = null!;
    public DateTime StartedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
}
