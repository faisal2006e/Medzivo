using MediCore.Application.Common.Abstractions;

namespace MediCore.Application.Common.Security;

/// <summary>Which accounts could open the clinic to others: those that need an authenticator (spec §14).</summary>
public static class Privilege
{
    private static readonly string[] Codes =
        [Permissions.User.Create, Permissions.User.Update, Permissions.User.Delete, Permissions.Role.Manage, Permissions.Settings.Update];

    public static bool Includes(RolePermissionSet permissions) => permissions.IsSuperAdmin || Codes.Any(permissions.Has);
}
