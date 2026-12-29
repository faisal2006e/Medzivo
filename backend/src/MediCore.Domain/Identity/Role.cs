using MediCore.Domain.Common;

namespace MediCore.Domain.Identity;

[Audited(Module = "Roles")]
public class Role : AuditableEntity<int>, ISoftDelete
{
    public const int NameMaxLength = 100;
    public const int DescriptionMaxLength = 500;

    /// <summary>The system role that implicitly holds every permission.</summary>
    public const string SuperAdminName = "Super Admin";

    private readonly List<RolePermission> _permissions = [];

    private Role()
    {
    }

    public Role(string name, string? description, bool isSystem = false)
    {
        Name = name.Trim();
        Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        IsSystem = isSystem;
    }

    public string Name { get; private set; } = null!;
    public string? Description { get; private set; }

    /// <summary>System roles (Super Admin) cannot be edited, deleted or have their permissions changed.</summary>
    public bool IsSystem { get; private set; }

    public IReadOnlyCollection<RolePermission> Permissions => _permissions;

    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public bool IsSuperAdmin => IsSystem && Name == SuperAdminName;

    public void Update(string name, string? description)
    {
        EnsureEditable();
        Name = name.Trim();
        Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
    }

    /// <summary>Replaces the permission set; returns true when anything changed.</summary>
    public bool SetPermissions(IReadOnlyCollection<int> permissionIds)
    {
        EnsureEditable();
        var wanted = permissionIds.ToHashSet();
        var removed = _permissions.RemoveAll(rp => !wanted.Contains(rp.PermissionId));
        var existing = _permissions.Select(rp => rp.PermissionId).ToHashSet();
        var added = 0;
        foreach (var id in wanted.Where(id => !existing.Contains(id)))
        {
            _permissions.Add(new RolePermission(Id, id));
            added++;
        }

        return removed > 0 || added > 0;
    }

    /// <summary>Used only by the seeder to (re)grant permissions to a freshly created role.</summary>
    public void GrantSeedPermissions(IEnumerable<int> permissionIds)
    {
        var existing = _permissions.Select(rp => rp.PermissionId).ToHashSet();
        foreach (var id in permissionIds.Where(existing.Add))
        {
            _permissions.Add(new RolePermission(Id, id));
        }
    }

    public void EnsureEditable()
    {
        if (IsSystem)
        {
            throw new BusinessRuleException(ErrorCodes.SystemRecord, $"The '{Name}' role is a system role and cannot be changed.");
        }
    }
}
