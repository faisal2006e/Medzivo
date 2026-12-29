using MediCore.Application.Common.Abstractions;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Identity;

internal static class SessionRevocation
{
    /// <summary>
    /// Signs a user out everywhere: revokes every live refresh token. Their access token dies on
    /// the next request because the security stamp was rotated.
    /// </summary>
    public static Task<int> RevokeRefreshTokensAsync(this IAppDbContext db, int userId, DateTime now, string reason, CancellationToken cancellationToken) =>
        db.RefreshTokens
            .Where(t => t.UserId == userId && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason), cancellationToken);
}
