using MediCore.Domain.Common;

namespace MediCore.Domain.Email;

/// <summary>What a template is for, which decides what it may say (docs/33 §2).</summary>
public enum EmailTemplateKind : byte
{
    /// <summary>A report that goes out on a schedule (docs/32 §6).</summary>
    Report = 1,
}

/// <summary>
/// An email a clinic designed (docs/33): its subject, and the blocks that make up the message.
///
/// <para>
/// The blocks are JSON for the same reason a label's elements and a report's blueprint are: one
/// thing, read and written whole, never searched. What may be in it is not a free hand — every block
/// is a shape the server declared, and the merge fields are names the server provides for that kind
/// of message. A template is therefore never a way to put markup, a script or a tracking pixel into
/// a clinic's outgoing mail.
/// </para>
///
/// <para>
/// One template of each kind is the <b>default</b> — the one used when nothing else is chosen. A
/// clinic that has designed none still sends: the renderer has a plain built-in layout for every kind,
/// so email works on the day a clinic switches its mailbox on.
/// </para>
/// </summary>
public class EmailTemplate : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int NameMaxLength = 100;
    public const int SubjectMaxLength = 200;

    /// <summary>Longer than this is a newsletter somebody pasted in, not a template they designed.</summary>
    public const int BodyMaxLength = 24000;

    private EmailTemplate()
    {
    }

    public EmailTemplate(string name, EmailTemplateKind kind, string subject, string body)
    {
        Kind = kind;
        Update(name, subject, body);
        IsActive = true;
    }

    public string Name { get; private set; } = null!;

    public EmailTemplateKind Kind { get; private set; }

    /// <summary>The subject line, which may carry merge fields like the message does.</summary>
    public string Subject { get; private set; } = null!;

    /// <summary>The blocks and the styling, as JSON; the shape is <c>EmailTemplateBody</c>.</summary>
    public string Body { get; private set; } = null!;

    /// <summary>The one used when nothing else is chosen. At most one per kind.</summary>
    public bool IsDefault { get; private set; }

    public bool IsActive { get; private set; }

    public bool IsDeleted { get; private set; }

    public DateTime? DeletedAt { get; private set; }

    public int? DeletedBy { get; private set; }

    public byte[] RowVersion { get; private set; } = [];

    public void Update(string name, string subject, string body)
    {
        Name = name.Trim();
        Subject = subject.Trim();
        Body = body;
    }

    /// <summary>Set through the service, which takes it off whichever template of this kind held it.</summary>
    public void SetDefault(bool isDefault)
    {
        if (isDefault && !IsActive)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "A template that is out of use cannot be the default one.");
        }

        IsDefault = isDefault;
    }

    public void SetActive(bool active)
    {
        if (!active && IsDefault)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Make another template of this kind the default one first.");
        }

        IsActive = active;
    }
}
