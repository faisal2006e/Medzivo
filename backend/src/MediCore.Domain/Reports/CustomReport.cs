using MediCore.Domain.Common;

namespace MediCore.Domain.Reports;

/// <summary>
/// A report a clinic built for itself (docs/32): what it is called, and the blueprint that says where
/// its rows come from and what is done to them.
///
/// <para>
/// The blueprint is JSON rather than a set of tables, for the same reason a label's elements are:
/// it is one thing, only ever read and written whole, and never searched. What may be in it is not
/// a free hand — the service parses it against the chosen source's declared fields before it is
/// stored, and again before it is run, so a blueprint that was legal when it was saved cannot run
/// as something else later.
/// </para>
///
/// <para>
/// A custom report carries no permissions of its own. It runs under the permissions of the source
/// it reads — a report over sales needs <c>Report.Sales</c> like every built-in sales report, and a
/// column over costs disappears for somebody without <c>Product.ViewCost</c>. Building one is
/// therefore not a way to see anything the clinic would not already show you.
/// </para>
/// </summary>
public class CustomReport : AuditableEntity<int>, ISoftDelete, IHasRowVersion
{
    public const int NameMaxLength = 100;
    public const int DescriptionMaxLength = 400;
    public const int SourceMaxLength = 60;

    /// <summary>A blueprint longer than this is not a report somebody built by hand.</summary>
    public const int BlueprintMaxLength = 16000;

    private CustomReport()
    {
    }

    public CustomReport(string name, string? description, string source, string blueprint)
    {
        Update(name, description, source, blueprint);
        IsActive = true;
    }

    public string Name { get; private set; } = null!;

    public string? Description { get; private set; }

    /// <summary>The report source it reads (<c>sale-lines</c>, <c>stock</c>, …).</summary>
    public string Source { get; private set; } = null!;

    /// <summary>The blueprint as JSON; the shape is <c>ReportBlueprint</c>.</summary>
    public string Blueprint { get; private set; } = null!;

    /// <summary>A report out of use stays in the builder's list but is off the report catalogue.</summary>
    public bool IsActive { get; private set; }

    public bool IsDeleted { get; private set; }

    public DateTime? DeletedAt { get; private set; }

    public int? DeletedBy { get; private set; }

    public byte[] RowVersion { get; private set; } = [];

    public void Update(string name, string? description, string source, string blueprint)
    {
        Name = name.Trim();
        Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        Source = source.Trim();
        Blueprint = blueprint;
    }

    public void SetActive(bool active) => IsActive = active;
}
