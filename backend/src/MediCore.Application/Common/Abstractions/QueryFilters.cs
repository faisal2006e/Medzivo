namespace MediCore.Application.Common.Abstractions;

/// <summary>
/// The global query filters by name. Clinical code drops <see cref="SoftDelete"/> when it must show a
/// deleted row; it never calls <c>IgnoreQueryFilters()</c> bare, which would drop the branch filter too.
/// </summary>
public static class QueryFilters
{
    public const string SoftDelete = "SoftDelete";
    public const string Branch = "Branch";

    public static readonly string[] Deleted = [SoftDelete];
}
