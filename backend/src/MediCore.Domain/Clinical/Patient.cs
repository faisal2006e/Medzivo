using MediCore.Domain.Common;

namespace MediCore.Domain.Clinical;

public enum Gender : byte { Unknown = 0, Male = 1, Female = 2, Other = 3 }

public sealed record PatientDetails(
    string FullName,
    DateOnly? DateOfBirth,
    Gender Gender,
    string? BloodGroup,
    string? Phone,
    string? Email,
    string? NationalId,
    string? Address,
    string? City,
    string? EmergencyContactName,
    string? EmergencyContactPhone,
    string? EmergencyContactRelation,
    int? BranchId,
    string? Notes);

/// <summary>
/// A person this clinic looks after: identity and demographics only (spec §3.1). Clinical records
/// point here. The registry is the whole clinic's; what is written about a patient is a branch's.
/// </summary>
[Audited(Module = "Patients")]
public class Patient : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int CodeMaxLength = 30;
    public const int NameMaxLength = 150;

    public static readonly IReadOnlyList<string> BloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

    private Patient()
    {
    }

    public Patient(string code, PatientDetails details)
    {
        Code = code.Trim();
        IsActive = true;
        Update(details);
    }

    /// <summary>The medical record number.</summary>
    public string Code { get; private set; } = null!;
    public string FullName { get; private set; } = null!;
    public DateOnly? DateOfBirth { get; private set; }
    public Gender Gender { get; private set; }
    public string? BloodGroup { get; private set; }
    public string? Phone { get; private set; }
    public string? Email { get; private set; }
    public string? NationalId { get; private set; }
    public string? Address { get; private set; }
    public string? City { get; private set; }
    public string? EmergencyContactName { get; private set; }
    public string? EmergencyContactPhone { get; private set; }
    public string? EmergencyContactRelation { get; private set; }

    /// <summary>Where they are registered; not a limit on where they may be seen.</summary>
    public int? BranchId { get; private set; }
    public string? Notes { get; private set; }
    public string? PhotoPath { get; private set; }

    /// <summary>Communication preferences (spec §13): nothing is sent by a channel left off.</summary>
    public bool AllowEmail { get; private set; }
    public bool AllowSms { get; private set; }

    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Update(PatientDetails d)
    {
        if (d.BloodGroup is { Length: > 0 } group && !BloodGroups.Contains(group))
        {
            throw ValidationFailedException.ForField("bloodGroup", "Choose a blood group from the list.");
        }

        FullName = d.FullName.Trim();
        DateOfBirth = d.DateOfBirth;
        Gender = d.Gender;
        BloodGroup = Text.Clean(d.BloodGroup);
        Phone = Text.Clean(d.Phone);
        Email = Text.Clean(d.Email);
        NationalId = Text.Clean(d.NationalId);
        Address = Text.Clean(d.Address);
        City = Text.Clean(d.City);
        EmergencyContactName = Text.Clean(d.EmergencyContactName);
        EmergencyContactPhone = Text.Clean(d.EmergencyContactPhone);
        EmergencyContactRelation = Text.Clean(d.EmergencyContactRelation);
        BranchId = d.BranchId;
        Notes = Text.Clean(d.Notes);
    }

    /// <summary>What a patient may change about themselves from the portal: how to reach them, never who they are.</summary>
    public void UpdateContact(string? phone, string? email, string? address, string? city)
    {
        Phone = Text.Clean(phone);
        Email = Text.Clean(email);
        Address = Text.Clean(address);
        City = Text.Clean(city);
    }

    public void SetPreferences(bool allowEmail, bool allowSms)
    {
        AllowEmail = allowEmail;
        AllowSms = allowSms;
    }

    public void SetPhoto(string? path) => PhotoPath = path;

    public void SetActive(bool active) => IsActive = active;
}

public enum HistoryKind : byte { Medical = 1, Surgical = 2, Family = 3, Medication = 4, Immunization = 5, Social = 6 }

/// <summary>One line of a patient's background (spec §3.2). Marked wrong rather than deleted.</summary>
[Audited(Module = "Patients")]
public class HistoryEntry : AuditableEntity<int>, ISoftDelete
{
    private HistoryEntry()
    {
    }

    public HistoryEntry(int patientId, HistoryKind kind)
    {
        PatientId = patientId;
        Kind = kind;
    }

    public int PatientId { get; private set; }
    public HistoryKind Kind { get; private set; }
    public string Title { get; private set; } = null!;
    public string? Details { get; private set; }

    /// <summary>For family history: whose condition it is.</summary>
    public string? Relation { get; private set; }
    public DateOnly? OccurredOn { get; private set; }
    public bool IsCurrent { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(HistoryKind kind, string title, string? details, string? relation, DateOnly? occurredOn, bool isCurrent)
    {
        Kind = kind;
        Title = title.Trim();
        Details = Text.Clean(details);
        Relation = Text.Clean(relation);
        OccurredOn = occurredOn;
        IsCurrent = isCurrent;
    }
}

public enum AllergyCategory : byte { Drug = 1, Food = 2, Environment = 3, Other = 4 }

public enum AllergySeverity : byte { Mild = 1, Moderate = 2, Severe = 3 }

[Audited(Module = "Patients")]
public class Allergy : AuditableEntity<int>, ISoftDelete
{
    private Allergy()
    {
    }

    public Allergy(int patientId) => PatientId = patientId;

    public int PatientId { get; private set; }
    public string Substance { get; private set; } = null!;
    public AllergyCategory Category { get; private set; }
    public AllergySeverity Severity { get; private set; }
    public string? Reaction { get; private set; }
    public DateOnly? NotedOn { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string substance, AllergyCategory category, AllergySeverity severity, string? reaction, DateOnly? notedOn, bool isActive)
    {
        Substance = substance.Trim();
        Category = category;
        Severity = severity;
        Reaction = Text.Clean(reaction);
        NotedOn = notedOn;
        IsActive = isActive;
    }
}

/// <summary>An ongoing or past condition — the problem list, apart from any one visit's diagnosis.</summary>
[Audited(Module = "Patients")]
public class PatientCondition : AuditableEntity<int>, ISoftDelete
{
    private PatientCondition()
    {
    }

    public PatientCondition(int patientId) => PatientId = patientId;

    public int PatientId { get; private set; }
    public int? DiagnosisId { get; private set; }
    public string Name { get; private set; } = null!;
    public DateOnly? OnsetOn { get; private set; }
    public DateOnly? ResolvedOn { get; private set; }
    public string? Notes { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(int? diagnosisId, string name, DateOnly? onsetOn, DateOnly? resolvedOn, string? notes)
    {
        if (onsetOn is { } start && resolvedOn is { } end && end < start)
        {
            throw ValidationFailedException.ForField("resolvedOn", "It cannot have ended before it began.");
        }

        DiagnosisId = diagnosisId;
        Name = name.Trim();
        OnsetOn = onsetOn;
        ResolvedOn = resolvedOn;
        Notes = Text.Clean(notes);
    }
}

public enum ConsentType : byte { Treatment = 1, DataProcessing = 2, PortalAccess = 3, InformationSharing = 4, Procedure = 5 }

/// <summary>A consent as it was given (spec §15). Withdrawing one keeps the record that it once stood.</summary>
[Audited(Module = "Consents")]
public class PatientConsent : AuditableEntity<int>
{
    private PatientConsent()
    {
    }

    public PatientConsent(int patientId, ConsentType type, string givenBy, string? notes, DateTime now)
    {
        PatientId = patientId;
        Type = type;
        GivenBy = givenBy.Trim();
        Notes = Text.Clean(notes);
        GivenAt = now;
    }

    public int PatientId { get; private set; }
    public ConsentType Type { get; private set; }
    public string GivenBy { get; private set; } = null!;
    public string? Notes { get; private set; }
    public DateTime GivenAt { get; private set; }
    public DateTime? WithdrawnAt { get; private set; }
    public string? WithdrawnReason { get; private set; }

    public void Withdraw(string? reason, DateTime now)
    {
        if (WithdrawnAt is not null)
        {
            throw new ConflictException(ErrorCodes.InvalidState, "This consent has already been withdrawn.");
        }

        WithdrawnAt = now;
        WithdrawnReason = Text.Clean(reason);
    }
}

/// <summary>A patient's own way in to the portal (spec §13). It opens that patient's released records and nothing else.</summary>
[Audited(Module = "Patients")]
public class PortalAccount : AuditableEntity<int>
{
    private PortalAccount()
    {
    }

    public PortalAccount(int patientId, string login, string passwordHash)
    {
        PatientId = patientId;
        Login = login.Trim();
        PasswordHash = passwordHash;
        MustChangePassword = true;
        IsActive = true;
    }

    public int PatientId { get; private set; }
    public Patient Patient { get; private set; } = null!;
    public string Login { get; private set; } = null!;
    [Sensitive] public string PasswordHash { get; private set; } = null!;
    public bool MustChangePassword { get; private set; }
    public bool IsActive { get; private set; }
    [NotAudited] public int FailedCount { get; private set; }
    [NotAudited] public DateTime? LockedUntil { get; private set; }
    [NotAudited] public DateTime? LastLoginAt { get; private set; }

    public void Reissue(string login, string passwordHash)
    {
        Login = login.Trim();
        SetPassword(passwordHash, mustChange: true);
        IsActive = true;
    }

    public void SetPassword(string passwordHash, bool mustChange)
    {
        PasswordHash = passwordHash;
        MustChangePassword = mustChange;
        FailedCount = 0;
        LockedUntil = null;
    }

    public void SignedIn(DateTime now)
    {
        FailedCount = 0;
        LockedUntil = null;
        LastLoginAt = now;
    }

    public void SetActive(bool active) => IsActive = active;
}

public class PortalSession : Entity<long>
{
    private PortalSession()
    {
    }

    public PortalSession(int accountId, string tokenHash, DateTime now, DateTime expiresAt)
    {
        AccountId = accountId;
        TokenHash = tokenHash;
        CreatedAt = now;
        ExpiresAt = expiresAt;
    }

    public int AccountId { get; private set; }
    public PortalAccount Account { get; private set; } = null!;
    public string TokenHash { get; private set; } = null!;
    public DateTime CreatedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
}
