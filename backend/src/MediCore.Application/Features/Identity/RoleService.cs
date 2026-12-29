using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Security;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Identity;

/// <summary>
/// Roles and their permission sets. Guard rails: Super Admin is read-only; nobody grants a
/// permission they do not hold (no privilege escalation through the role editor); nobody edits
/// the permissions of their own role; a role with users cannot be deleted.
/// </summary>
public sealed class RoleService(
    IAppDbContext db,
    ICurrentUser currentUser,
    ICurrentPermissions currentPermissions,
    IPermissionCache permissionCache,
    IUserSessionCache sessionCache,
    IAuditWriter audit)
{
    public static IReadOnlyList<PermissionGroupDto> Catalog { get; } =
        Permissions.All
            .GroupBy(p => p.Module)
            .Select(g => new PermissionGroupDto(g.Key, g.Select(p => new PermissionItemDto(p.Code, p.Description)).ToList()))
            .ToList();

    public async Task<RoleDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var role = await db.Roles.AsNoTracking()
            .Where(r => r.Id == id)
            .Select(r => new
            {
                r.Id,
                r.Name,
                r.Description,
                r.IsSystem,
                UserCount = db.Users.Count(u => u.RoleId == r.Id),
                Codes = r.Permissions.Select(p => p.Permission.Code).ToList(),
                r.CreatedAt,
                r.UpdatedAt,
            })
            .SingleOrDefaultAsync(cancellationToken)
            ?? throw NotFoundException.For("Role", id);

        var isSuperAdmin = role.IsSystem && role.Name == Role.SuperAdminName;
        var codes = isSuperAdmin ? Permissions.All.Select(p => p.Code).ToList() : SortByCatalog(role.Codes);
        return new RoleDto(role.Id, role.Name, role.Description, role.IsSystem, isSuperAdmin, role.UserCount, codes, role.CreatedAt, role.UpdatedAt);
    }

    public async Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var query = db.Roles.AsNoTracking();

        // Only a Super Admin may assign the Super Admin role, so only they see it offered.
        if (!caller.IsSuperAdmin)
        {
            query = query.Where(r => !(r.IsSystem && r.Name == Role.SuperAdminName));
        }

        var ids = request.ParseIds();
        if (ids.Count > 0)
        {
            query = query.Where(r => ids.Contains(r.Id));
        }
        else if (request.Term is { } term)
        {
            query = query.Where(r => r.Name.Contains(term));
        }

        var ordered = query.OrderBy(r => r.Name).ThenBy(r => r.Id)
            .Select(r => new { r.Id, r.Name, Users = db.Users.Count(u => u.RoleId == r.Id) });
        return await Lookup.PageAsync(ordered, request with { Page = ids.Count > 0 ? 1 : request.Page, PageSize = ids.Count > 0 ? LookupRequest.MaxPageSize : request.PageSize },
            r => new LookupItem(Lookup.Id(r.Id), r.Name, null, r.Users == 1 ? "1 user" : $"{r.Users} users"), cancellationToken);
    }

    public async Task<RoleDto> CreateAsync(CreateRoleRequest request, CancellationToken cancellationToken = default)
    {
        var name = request.Name.Trim();
        await EnsureNameFreeAsync(name, null, cancellationToken);
        var codes = Normalize(request.PermissionCodes ?? []);
        await EnsureCallerHoldsAsync(codes, cancellationToken);

        var permissionIds = await PermissionIdsAsync(codes, cancellationToken);
        var role = new Role(name, request.Description);
        role.SetPermissions(permissionIds);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        db.Roles.Add(role);
        await db.SaveChangesAsync(cancellationToken);
        audit.Log(new AuditEvent(AuditActions.PermissionChanged, "Roles")
        {
            EntityName = nameof(Role),
            RecordId = Lookup.Id(role.Id),
            OldValues = new { permissions = Array.Empty<string>() },
            NewValues = new { permissions = codes },
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(role.Id, cancellationToken);
    }

    public async Task<RoleDto> UpdateAsync(int id, UpdateRoleRequest request, CancellationToken cancellationToken = default)
    {
        var role = await db.Roles.SingleOrDefaultAsync(r => r.Id == id, cancellationToken) ?? throw NotFoundException.For("Role", id);
        var name = request.Name.Trim();
        await EnsureNameFreeAsync(name, id, cancellationToken);
        role.Update(name, request.Description);
        await db.SaveChangesAsync(cancellationToken);
        permissionCache.Invalidate(role.Id);
        return await GetAsync(role.Id, cancellationToken);
    }

    public async Task<RoleDto> SetPermissionsAsync(int id, SetRolePermissionsRequest request, CancellationToken cancellationToken = default)
    {
        var role = await db.Roles.Include(r => r.Permissions).ThenInclude(rp => rp.Permission)
            .SingleOrDefaultAsync(r => r.Id == id, cancellationToken) ?? throw NotFoundException.For("Role", id);
        role.EnsureEditable();

        var callerRoleId = currentUser.UserId is { } userId ? (await sessionCache.GetAsync(userId, cancellationToken))?.RoleId : null;
        if (callerRoleId == role.Id)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "You cannot change the permissions of your own role.");
        }

        var before = SortByCatalog(role.Permissions.Select(p => p.Permission.Code));
        var after = Normalize(request.PermissionCodes);

        // The caller must hold every permission the role will have and every one being removed:
        // editing a role more powerful than yourself is refused.
        await EnsureCallerHoldsAsync(after.Union(before.Except(after, StringComparer.Ordinal), StringComparer.Ordinal).ToList(), cancellationToken);

        var changed = role.SetPermissions(await PermissionIdsAsync(after, cancellationToken));
        if (changed)
        {
            audit.Log(new AuditEvent(AuditActions.PermissionChanged, "Roles")
            {
                EntityName = nameof(Role),
                RecordId = Lookup.Id(role.Id),
                OldValues = new { permissions = before },
                NewValues = new { permissions = after },
            });
            await db.SaveChangesAsync(cancellationToken);
            permissionCache.Invalidate(role.Id);
        }

        return await GetAsync(role.Id, cancellationToken);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var role = await db.Roles.SingleOrDefaultAsync(r => r.Id == id, cancellationToken) ?? throw NotFoundException.For("Role", id);
        role.EnsureEditable();
        var users = await db.Users.CountAsync(u => u.RoleId == id, cancellationToken);
        if (users > 0)
        {
            throw new BusinessRuleException(ErrorCodes.InUse, $"The role '{role.Name}' is assigned to {users} user(s) and cannot be deleted.", new Dictionary<string, object?> { ["userCount"] = users });
        }

        db.Roles.Remove(role); // soft delete
        await db.SaveChangesAsync(cancellationToken);
        permissionCache.Invalidate(role.Id);
    }

    private async Task EnsureNameFreeAsync(string name, int? exceptId, CancellationToken cancellationToken)
    {
        if (await db.Roles.AnyAsync(r => r.Name == name && r.Id != exceptId, cancellationToken))
        {
            throw ConflictException.Duplicate("name", $"A role named '{name}' already exists.");
        }
    }

    private async Task EnsureCallerHoldsAsync(IReadOnlyCollection<string> codes, CancellationToken cancellationToken)
    {
        var caller = await currentPermissions.GetAsync(cancellationToken);
        var missing = codes.Where(c => !caller.Has(c)).ToList();
        if (missing.Count > 0)
        {
            throw new ForbiddenException(
                $"You cannot grant or revoke permissions you do not hold: {string.Join(", ", missing)}.",
                new Dictionary<string, object?> { ["permissions"] = missing });
        }
    }

    private async Task<List<int>> PermissionIdsAsync(IReadOnlyCollection<string> codes, CancellationToken cancellationToken)
    {
        if (codes.Count == 0)
        {
            return [];
        }

        var rows = await db.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code)).Select(p => new { p.Id, p.Code }).ToListAsync(cancellationToken);
        if (rows.Count != codes.Count)
        {
            var unknown = codes.Except(rows.Select(r => r.Code), StringComparer.Ordinal);
            throw ValidationFailedException.ForField("permissionCodes", $"Unknown permissions: {string.Join(", ", unknown)}.");
        }

        return rows.Select(r => r.Id).ToList();
    }

    private static List<string> Normalize(IEnumerable<string> codes) =>
        SortByCatalog(codes.Where(c => !string.IsNullOrWhiteSpace(c)).Select(c => c.Trim()).Distinct(StringComparer.Ordinal));

    private static readonly Dictionary<string, int> CatalogOrder =
        Permissions.All.Select((p, i) => (p.Code, i)).ToDictionary(x => x.Code, x => x.i, StringComparer.Ordinal);

    private static List<string> SortByCatalog(IEnumerable<string> codes) =>
        codes.OrderBy(c => CatalogOrder.TryGetValue(c, out var i) ? i : int.MaxValue).ThenBy(c => c, StringComparer.Ordinal).ToList();
}
