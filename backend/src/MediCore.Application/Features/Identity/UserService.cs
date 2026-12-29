using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Domain.Audit;
using MediCore.Domain.Clinics;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Identity;

/// <summary>
/// User administration with the guard rails of docs/06 §5: only a Super Admin touches Super
/// Admins, nobody changes their own role/status, the last active Super Admin is protected, and a
/// role change, deactivation, password reset or deletion signs the user out everywhere. The MediCore
/// Support account (docs/27) is MediCore's: nobody here changes it, and it counts towards no plan limit.
/// </summary>
public sealed class UserService(
    IAppDbContext db,
    IPasswordHasher hasher,
    ISettingsService settings,
    ICurrentUser currentUser,
    ICurrentPermissions currentPermissions,
    IPermissionCache permissionCache,
    IUserSessionCache sessionCache,
    IAuditWriter audit,
    TimeProvider time,
    BranchScope scope,
    ITenantContext tenant,
    IOptions<AuthenticatorOptions> authenticators)
{
    public async Task<UserDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        await Project(db.Users.AsNoTracking().Where(u => u.Id == id)).SingleOrDefaultAsync(cancellationToken)
        ?? throw NotFoundException.For("User", id);

    public async Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var query = db.Users.AsNoTracking();
        var ids = request.ParseIds();
        if (ids.Count > 0)
        {
            var selected = await query.Where(u => ids.Contains(u.Id)).Select(u => new { u.Id, u.FullName, u.Username, Role = u.Role.Name, u.IsActive }).ToListAsync(cancellationToken);
            return new LookupResult(selected.Select(u => new LookupItem(Lookup.Id(u.Id), u.FullName, u.Username, u.Role, !u.IsActive)).ToList(), false);
        }

        if (!request.IncludeInactive)
        {
            query = query.Where(u => u.IsActive);
        }

        if (request.Term is { } term)
        {
            query = query.Where(u => u.FullName.Contains(term) || u.Username.Contains(term));
        }

        var ordered = query.OrderBy(u => u.FullName).ThenBy(u => u.Id)
            .Select(u => new { u.Id, u.FullName, u.Username, Role = u.Role.Name, u.IsActive });
        return await Lookup.PageAsync(ordered, request, u => new LookupItem(Lookup.Id(u.Id), u.FullName, u.Username, u.Role, !u.IsActive), cancellationToken);
    }

    public async Task<UserDto> CreateAsync(CreateUserRequest request, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var role = await RequireRoleAsync(request.RoleId, cancellationToken);
        if (role.IsSuperAdmin && !caller.IsSuperAdmin)
        {
            throw new ForbiddenException("Only a Super Admin can assign the Super Admin role.");
        }

        PlanLimits.EnsureRoom(tenant, PlanLimits.Users, await db.Users.CountAsync(u => u.IsActive && !u.IsSupport, cancellationToken));
        var username = request.Username.Trim();
        if (tenant.IsMultiTenant && SupportAccount.IsReservedUsername(username))
        {
            throw ValidationFailedException.ForField("username", "Usernames starting with 'medicore' are kept for Medzivo.");
        }

        if (await db.Users.AnyAsync(u => u.Username == username, cancellationToken))
        {
            throw ConflictException.Duplicate("username", $"The username '{username}' is already taken.");
        }

        await EnsureEmailFreeAsync(request.Email, null, cancellationToken);
        await EnsureEmployeeLinkableAsync(request.EmployeeId, null, cancellationToken);
        PasswordPolicy.EnsureValid("password", request.Password, await settings.GetAsync<SecuritySettings>(cancellationToken), username);

        var user = new User(username, request.FullName, request.Email, hasher.Hash(request.Password), role.Id, request.EmployeeId, request.MustChangePassword);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        db.Users.Add(user);
        await db.SaveChangesAsync(cancellationToken);
        await SetBranchesAsync(user, request.AllBranches, request.BranchIds ?? [], caller, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(user.Id, cancellationToken);
    }

    public async Task<UserDto> UpdateAsync(int id, UpdateUserRequest request, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var user = await LoadForChangeAsync(id, caller, cancellationToken);
        db.ExpectRowVersion(user, request.RowVersion);

        var now = time.GetUtcNow().UtcDateTime;
        var roleChanged = user.RoleId != request.RoleId;
        RolePermissionSet? oldPermissions = null;
        RolePermissionSet? newPermissions = null;

        if (roleChanged)
        {
            if (user.Id == currentUser.UserId)
            {
                throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "You cannot change your own role.");
            }

            var newRole = await RequireRoleAsync(request.RoleId, cancellationToken);
            if (newRole.IsSuperAdmin && !caller.IsSuperAdmin)
            {
                throw new ForbiddenException("Only a Super Admin can assign the Super Admin role.");
            }

            if (user.Role.IsSuperAdmin && user.IsActive)
            {
                await EnsureAnotherActiveSuperAdminAsync(user.Id, "demoted", cancellationToken);
            }

            oldPermissions = await permissionCache.GetAsync(user.RoleId, cancellationToken);
            newPermissions = await permissionCache.GetAsync(newRole.Id, cancellationToken);
        }

        await EnsureEmailFreeAsync(request.Email, user.Id, cancellationToken);
        if (request.EmployeeId != user.EmployeeId)
        {
            await EnsureEmployeeLinkableAsync(request.EmployeeId, user.Id, cancellationToken);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.UpdateProfile(request.FullName, request.Email, request.EmployeeId);
        if (roleChanged)
        {
            user.ChangeRole(request.RoleId);
            await db.RevokeRefreshTokensAsync(user.Id, now, RefreshTokenRevocationReasons.SecurityStampChanged, cancellationToken);
            audit.Log(new AuditEvent(AuditActions.PermissionChanged, "Users")
            {
                EntityName = nameof(User),
                RecordId = Lookup.Id(user.Id),
                OldValues = new { role = oldPermissions!.RoleName, permissions = Describe(oldPermissions) },
                NewValues = new { role = newPermissions!.RoleName, permissions = Describe(newPermissions) },
            });
        }

        if (await SetBranchesAsync(user, request.AllBranches, request.BranchIds ?? [], caller, cancellationToken))
        {
            await db.RevokeRefreshTokensAsync(user.Id, now, RefreshTokenRevocationReasons.SecurityStampChanged, cancellationToken);
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
        return await GetAsync(user.Id, cancellationToken);
    }

    /// <summary>For a lost phone: the user signs in with the password and sets a new one up.</summary>
    public async Task ResetAuthenticatorAsync(int id, CancellationToken cancellationToken = default)
    {
        authenticators.Value.EnsureEnabled();
        var user = await LoadForChangeAsync(id, await currentPermissions.GetAsync(cancellationToken), cancellationToken);
        EnsureNotSelf(user, "reset the authenticator of");
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.RemoveAuthenticator();
        await db.RevokeRefreshTokensAsync(user.Id, time.GetUtcNow().UtcDateTime, RefreshTokenRevocationReasons.SecurityStampChanged, cancellationToken);
        audit.Log(new AuditEvent(AuditActions.AuthenticatorRemoved, "Users") { EntityName = nameof(User), RecordId = Lookup.Id(user.Id) });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
    }

    public async Task<UserDto> ActivateAsync(int id, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var user = await LoadForChangeAsync(id, caller, cancellationToken);
        EnsureNotSelf(user, "activate or deactivate");
        if (!user.IsActive)
        {
            PlanLimits.EnsureRoom(tenant, PlanLimits.Users, await db.Users.CountAsync(u => u.IsActive && !u.IsSupport, cancellationToken));
        }

        user.Activate();
        await db.SaveChangesAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
        return await GetAsync(user.Id, cancellationToken);
    }

    public async Task<UserDto> DeactivateAsync(int id, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var user = await LoadForChangeAsync(id, caller, cancellationToken);
        EnsureNotSelf(user, "activate or deactivate");
        if (user.Role.IsSuperAdmin && user.IsActive)
        {
            await EnsureAnotherActiveSuperAdminAsync(user.Id, "deactivated", cancellationToken);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.Deactivate();
        await db.RevokeRefreshTokensAsync(user.Id, time.GetUtcNow().UtcDateTime, RefreshTokenRevocationReasons.UserDeactivated, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
        return await GetAsync(user.Id, cancellationToken);
    }

    public async Task ResetPasswordAsync(int id, ResetPasswordRequest request, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var user = await LoadForChangeAsync(id, caller, cancellationToken);
        PasswordPolicy.EnsureValid("newPassword", request.NewPassword, await settings.GetAsync<SecuritySettings>(cancellationToken), user.Username);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.SetPassword(hasher.Hash(request.NewPassword), request.MustChangePassword);
        await db.RevokeRefreshTokensAsync(user.Id, time.GetUtcNow().UtcDateTime, RefreshTokenRevocationReasons.PasswordChanged, cancellationToken);
        audit.Log(new AuditEvent(AuditActions.PasswordReset, "Users") { EntityName = nameof(User), RecordId = Lookup.Id(user.Id) });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var user = await LoadForChangeAsync(id, caller, cancellationToken);
        EnsureNotSelf(user, "delete");
        if (user.Role.IsSuperAdmin && user.IsActive)
        {
            await EnsureAnotherActiveSuperAdminAsync(user.Id, "deleted", cancellationToken);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        user.RotateSecurityStamp();
        db.Users.Remove(user); // soft delete (interceptor)
        await db.RevokeRefreshTokensAsync(user.Id, time.GetUtcNow().UtcDateTime, RefreshTokenRevocationReasons.UserDeactivated, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        sessionCache.Invalidate(user.Id);
    }

    private IQueryable<UserDto> Project(IQueryable<User> query) =>
        query.Select(u => new UserDto(
            u.Id,
            u.Username,
            u.FullName,
            u.Email,
            u.RoleId,
            u.Role.Name,
            u.EmployeeId,
            u.Employee != null ? u.Employee.FullName : null,
            u.IsActive,
            u.MustChangePassword,
            u.LastLoginAt,
            u.LockoutEndAt,
            u.CreatedAt,
            u.UpdatedAt,
            RowVersions.Encode(u.RowVersion),
            u.IsSupport,
            u.AllBranches,
            db.UserBranches.Where(b => b.UserId == u.Id).Select(b => b.BranchId).ToList(),
            u.TotpSecret != null));

    /// <summary>Loads a user to change; non-Super-Admins may not change Super Admin users, and nobody changes MediCore Support.</summary>
    private async Task<User> LoadForChangeAsync(int id, RolePermissionSet caller, CancellationToken cancellationToken)
    {
        var user = await db.Users.Include(u => u.Role).SingleOrDefaultAsync(u => u.Id == id, cancellationToken)
            ?? throw NotFoundException.For("User", id);
        if (user.IsSupport)
        {
            throw new BusinessRuleException(
                ErrorCodes.SystemRecord,
                "Medzivo Support is kept by Medzivo: it cannot be changed, switched off, given a password or deleted. Its visits are listed under Settings, Medzivo Support.");
        }

        if (user.Role.IsSuperAdmin && !caller.IsSuperAdmin)
        {
            throw new ForbiddenException("Only a Super Admin can change a Super Admin user.");
        }

        return user;
    }

    /// <summary>
    /// Where the user works, and so whose records they see. Nobody hands out a branch they do not work
    /// at themselves, or changes their own. True when something changed.
    /// </summary>
    private async Task<bool> SetBranchesAsync(User user, bool all, IReadOnlyList<int> branchIds, RolePermissionSet caller, CancellationToken cancellationToken)
    {
        var wanted = all ? [] : branchIds.Distinct().Order().ToList();
        var current = await db.UserBranches.Where(b => b.UserId == user.Id).ToListAsync(cancellationToken);
        var before = current.Select(b => b.BranchId).Order().ToList();
        if (user.AllBranches == all && before.SequenceEqual(wanted))
        {
            return false;
        }

        if (user.Id == currentUser.UserId)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "You cannot change your own branches.");
        }

        if (!caller.IsSuperAdmin && ((all && !scope.AllBranches) || wanted.Except(before).Any(id => !scope.Includes(id))))
        {
            throw new ForbiddenException("You can only give a user branches you work at yourself.");
        }

        if (await db.Branches.CountAsync(b => wanted.Contains(b.Id), cancellationToken) != wanted.Count)
        {
            throw ValidationFailedException.ForField("branchIds", "One of these branches no longer exists.");
        }

        db.UserBranches.RemoveRange(current.Where(b => !wanted.Contains(b.BranchId)));
        db.UserBranches.AddRange(wanted.Except(before).Select(id => new UserBranch(user.Id, id)));
        audit.Log(new AuditEvent(AuditActions.BranchesChanged, "Users")
        {
            EntityName = nameof(User),
            RecordId = Lookup.Id(user.Id),
            OldValues = new { allBranches = user.AllBranches, branchIds = before },
            NewValues = new { allBranches = all, branchIds = wanted },
        });
        user.SetAllBranches(all);
        return true;
    }

    private async Task<Role> RequireRoleAsync(int roleId, CancellationToken cancellationToken) =>
        await db.Roles.AsNoTracking().SingleOrDefaultAsync(r => r.Id == roleId, cancellationToken)
        ?? throw ValidationFailedException.ForField("roleId", "The selected role does not exist.");

    private async Task EnsureEmailFreeAsync(string? email, int? exceptUserId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return;
        }

        var normalized = email.Trim();
        if (await db.Users.AnyAsync(u => u.Email == normalized && u.Id != exceptUserId, cancellationToken))
        {
            throw ConflictException.Duplicate("email", "Another user already uses this email address.");
        }
    }

    private async Task EnsureEmployeeLinkableAsync(int? employeeId, int? exceptUserId, CancellationToken cancellationToken)
    {
        if (employeeId is null)
        {
            return;
        }

        if (!await db.Employees.AnyAsync(e => e.Id == employeeId && e.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("employeeId", "The selected employee does not exist or is inactive.");
        }

        if (await db.Users.AnyAsync(u => u.EmployeeId == employeeId && u.Id != exceptUserId, cancellationToken))
        {
            throw ConflictException.Duplicate("employeeId", "This employee is already linked to another user.");
        }
    }

    private async Task EnsureAnotherActiveSuperAdminAsync(int exceptUserId, string verb, CancellationToken cancellationToken)
    {
        var others = await db.Users.CountAsync(
            u => u.Id != exceptUserId && u.IsActive && !u.IsSupport && u.Role.IsSystem && u.Role.Name == Role.SuperAdminName,
            cancellationToken);
        if (others == 0)
        {
            throw new BusinessRuleException(ErrorCodes.LastSuperAdmin, $"The last active Super Admin cannot be {verb}.");
        }
    }

    private void EnsureNotSelf(User user, string action)
    {
        if (user.Id == currentUser.UserId)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, $"You cannot {action} your own account.");
        }
    }

    private static IReadOnlyList<string> Describe(RolePermissionSet set) =>
        set.IsSuperAdmin ? ["*"] : set.Codes.Order(StringComparer.Ordinal).ToList();
}
