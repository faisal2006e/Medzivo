using MediCore.Domain.Common;
using MediCore.Domain.Identity;

namespace MediCore.Domain.Clinical;

public sealed record DoctorDetails(
    string DisplayName, string? Speciality, string? Qualifications, string? RegistrationNumber, string? Phone, string? Email, int VisitMinutes, int? LetterPadId);

/// <summary>Somebody who consults here: what their letter pad says of them, and the user who signs as them.</summary>
[Audited(Module = "Doctors")]
public class Doctor : AuditableEntity<int>, ISoftDelete
{
    public const int NameMaxLength = 150;

    private Doctor()
    {
    }

    public Doctor(int? userId, DoctorDetails details)
    {
        UserId = userId;
        IsActive = true;
        Update(userId, details);
    }

    /// <summary>Only this user may sign as the doctor.</summary>
    public int? UserId { get; private set; }
    public User? User { get; private set; }
    public string DisplayName { get; private set; } = null!;
    public string? Speciality { get; private set; }
    public string? Qualifications { get; private set; }
    public string? RegistrationNumber { get; private set; }
    public string? Phone { get; private set; }
    public string? Email { get; private set; }
    public int VisitMinutes { get; private set; }

    /// <summary>The letter pad this doctor prints on; the clinic's default when none is chosen.</summary>
    public int? LetterPadId { get; private set; }

    /// <summary>A picture of the signature, kept with the private files.</summary>
    public string? SignaturePath { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(int? userId, DoctorDetails d)
    {
        UserId = userId;
        DisplayName = d.DisplayName.Trim();
        Speciality = Text.Clean(d.Speciality);
        Qualifications = Text.Clean(d.Qualifications);
        RegistrationNumber = Text.Clean(d.RegistrationNumber);
        Phone = Text.Clean(d.Phone);
        Email = Text.Clean(d.Email);
        VisitMinutes = d.VisitMinutes;
        LetterPadId = d.LetterPadId;
    }

    public void SetSignature(string? path) => SignaturePath = path;

    public void SetActive(bool active) => IsActive = active;
}

/// <summary>
/// A doctor's letter pad, drawn as Varnivo's labels are: a page in millimetres and what is printed
/// where on it. The space left for the clinical text is a box on the same page. The drawing is JSON —
/// read and written whole, never searched — and is validated element by element before it is kept.
/// </summary>
[Audited(Module = "Letter pads")]
public class LetterPad : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int NameMaxLength = 100;
    public const decimal MinSideMm = 90m;
    public const decimal MaxSideMm = 420m;

    private LetterPad()
    {
    }

    public LetterPad(string name, decimal widthMm, decimal heightMm, string body, string elements)
    {
        Update(name, widthMm, heightMm, body, elements);
        IsActive = true;
    }

    public string Name { get; private set; } = null!;
    public decimal WidthMm { get; private set; }
    public decimal HeightMm { get; private set; }

    /// <summary>JSON: the box the prescription, summary or letter is written in, and its type.</summary>
    [NotAudited] public string Body { get; private set; } = "{}";

    /// <summary>JSON: the elements printed around it, in the page's own millimetres.</summary>
    [NotAudited] public string Elements { get; private set; } = "[]";
    public bool IsDefault { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void Update(string name, decimal widthMm, decimal heightMm, string body, string elements)
    {
        if (widthMm is < MinSideMm or > MaxSideMm || heightMm is < MinSideMm or > MaxSideMm)
        {
            throw ValidationFailedException.ForField("widthMm", $"A page is between {MinSideMm:0} mm and {MaxSideMm:0} mm on each side.");
        }

        Name = name.Trim();
        WidthMm = decimal.Round(widthMm, 1);
        HeightMm = decimal.Round(heightMm, 1);
        Body = body;
        Elements = elements;
    }

    public void SetDefault(bool isDefault) => IsDefault = isDefault;
}
