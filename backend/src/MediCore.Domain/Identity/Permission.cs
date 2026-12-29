using MediCore.Domain.Common;

namespace MediCore.Domain.Identity;

/// <summary>
/// A row of the permission catalog. The catalog is defined in code and synced into this table at
/// startup; nobody creates or edits permissions through the API.
/// </summary>
public class Permission : Entity<int>
{
    public const int CodeMaxLength = 100;
    public const int ModuleMaxLength = 50;
    public const int DescriptionMaxLength = 200;

    private Permission()
    {
    }

    public Permission(string code, string module, string description)
    {
        Code = code;
        Module = module;
        Description = description;
    }

    public string Code { get; private set; } = null!;
    public string Module { get; private set; } = null!;
    public string Description { get; private set; } = null!;

    public bool Sync(string module, string description)
    {
        if (Module == module && Description == description)
        {
            return false;
        }

        Module = module;
        Description = description;
        return true;
    }
}

public class RolePermission
{
    private RolePermission()
    {
    }

    public RolePermission(int roleId, int permissionId)
    {
        RoleId = roleId;
        PermissionId = permissionId;
    }

    public int RoleId { get; private set; }
    public int PermissionId { get; private set; }
    public Permission Permission { get; private set; } = null!;
}
