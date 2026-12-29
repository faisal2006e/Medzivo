using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Identity;
using MediCore.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace MediCore.Infrastructure.Identity;

/// <summary>Role → permission set, cached in memory; invalidated explicitly whenever a role changes.</summary>
public sealed class PermissionCache(AppDbContext db, IMemoryCache cache, ITenantContext tenant) : IPermissionCache
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);

    /// <summary>Per clinic: role 1 of one clinic is not role 1 of another (docs/20 §4).</summary>
    private string CacheKey(int roleId) => $"{tenant.Scope}perm:role:{roleId}";

    public async Task<RolePermissionSet> GetAsync(int roleId, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(CacheKey(roleId), out RolePermissionSet? cached) && cached is not null)
        {
            return cached;
        }

        var role = await db.Roles.AsNoTracking()
            .Where(r => r.Id == roleId)
            .Select(r => new { r.Name, r.IsSystem, Codes = r.Permissions.Select(p => p.Permission.Code).ToList() })
            .SingleOrDefaultAsync(cancellationToken);

        var set = role is null
            ? new RolePermissionSet(roleId, string.Empty, false, new HashSet<string>(StringComparer.Ordinal))
            : new RolePermissionSet(roleId, role.Name, role.IsSystem && role.Name == Role.SuperAdminName, role.Codes.ToHashSet(StringComparer.Ordinal));
        cache.Set(CacheKey(roleId), set, Lifetime);
        return set;
    }

    public void Invalidate(int roleId) => cache.Remove(CacheKey(roleId));
}

/// <summary>
/// The per-request session check (active + security stamp + role), cached briefly so a
/// deactivation or password change from another node still bites within a minute.
/// </summary>
public sealed class UserSessionCache(AppDbContext db, IMemoryCache cache, ITenantContext tenant, TimeProvider time) : IUserSessionCache
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(1);

    private string CacheKey(int userId) => $"{tenant.Scope}session:user:{userId}";

    public async Task<UserSessionState?> GetAsync(int userId, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(CacheKey(userId), out UserSessionState? cached) && cached is not null)
        {
            return cached;
        }

        var now = time.GetUtcNow().UtcDateTime;
        var state = await db.Users.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new UserSessionState(u.Id, u.Username, u.RoleId, u.IsActive, u.SecurityStamp, u.MustChangePassword)
            {
                AllBranches = u.AllBranches,
                HasAuthenticator = u.TotpSecret != null || u.IsSupport,
                BranchIds = db.UserBranches.Where(b => b.UserId == u.Id).Select(b => b.BranchId).ToList(),
                Emergencies = db.EmergencyAccesses.Where(e => e.UserId == u.Id && e.ExpiresAt > now).Select(e => new EmergencyGrant(e.PatientId, e.ExpiresAt)).ToList(),
            })
            .SingleOrDefaultAsync(cancellationToken);
        if (state is not null)
        {
            cache.Set(CacheKey(userId), state, Lifetime);
        }

        return state;
    }

    public void Invalidate(int userId) => cache.Remove(CacheKey(userId));
}

/// <summary>
/// <see cref="ISessionRegistry"/> over the refresh-token families: a session is signed in while one
/// of its tokens is neither revoked nor expired. Answers are kept for 30 seconds and dropped when
/// this node revokes the family, so signing out here ends the access token at once, and on another
/// node within 30 seconds.
/// </summary>
public sealed class SessionRegistry(AppDbContext db, IMemoryCache cache, TimeProvider time, ITenantContext tenant) : ISessionRegistry
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromSeconds(30);

    private string CacheKey(Guid sessionId) => $"{tenant.Scope}session:family:{sessionId:N}";

    public async Task<bool> IsActiveAsync(Guid sessionId, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(CacheKey(sessionId), out bool cached))
        {
            return cached;
        }

        var now = time.GetUtcNow().UtcDateTime;
        var active = await db.RefreshTokens.AsNoTracking()
            .AnyAsync(t => t.FamilyId == sessionId && t.RevokedAt == null && t.ExpiresAt > now, cancellationToken);
        cache.Set(CacheKey(sessionId), active, Lifetime);
        return active;
    }

    public void Forget(Guid sessionId) => cache.Remove(CacheKey(sessionId));
}

/// <summary>The caller's effective permissions, resolved once per request.</summary>
public sealed class CurrentPermissions(ICurrentUser currentUser, IUserSessionCache sessions, IPermissionCache permissions) : ICurrentPermissions
{
    private static readonly RolePermissionSet Anonymous = new(0, string.Empty, false, new HashSet<string>(StringComparer.Ordinal));

    private RolePermissionSet? _resolved;

    public async Task<RolePermissionSet> GetAsync(CancellationToken cancellationToken = default)
    {
        if (_resolved is not null)
        {
            return _resolved;
        }

        if (currentUser.UserId is not { } userId || await sessions.GetAsync(userId, cancellationToken) is not { IsActive: true } session)
        {
            return _resolved = Anonymous;
        }

        return _resolved = await permissions.GetAsync(session.RoleId, cancellationToken);
    }
}
