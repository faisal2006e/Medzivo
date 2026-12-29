namespace MediCore.Domain.Common;

/// <summary>
/// Entities marked [Audited] get an AuditLogs row (old/new diff) for every insert, update and
/// delete, written in the same transaction as the change (BR-10).
/// </summary>
[AttributeUsage(AttributeTargets.Class, Inherited = true)]
public sealed class AuditedAttribute : Attribute
{
    /// <summary>Module name recorded on the audit row; defaults to the entity's namespace segment.</summary>
    public string? Module { get; init; }
}

/// <summary>The property is left out of audit diffs entirely (bookkeeping columns such as LastLoginAt).</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class NotAuditedAttribute : Attribute;

/// <summary>The property's value never appears in an audit row; changes are recorded as "***".</summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class SensitiveAttribute : Attribute;
