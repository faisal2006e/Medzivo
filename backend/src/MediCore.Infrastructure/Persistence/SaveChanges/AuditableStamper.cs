using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace MediCore.Infrastructure.Persistence.SaveChanges;

/// <summary>Fills the A-columns (CreatedAt/By, UpdatedAt/By) from the current user; callers never set them.</summary>
internal static class AuditableStamper
{
    public static void Apply(ChangeTracker tracker, int? userId, DateTime now)
    {
        foreach (var entry in tracker.Entries<IAuditable>())
        {
            switch (entry.State)
            {
                case EntityState.Added:
                    entry.Property(nameof(IAuditable.CreatedAt)).CurrentValue = now;
                    entry.Property(nameof(IAuditable.CreatedBy)).CurrentValue = userId;
                    break;
                case EntityState.Modified:
                    entry.Property(nameof(IAuditable.UpdatedAt)).CurrentValue = now;
                    entry.Property(nameof(IAuditable.UpdatedBy)).CurrentValue = userId;
                    entry.Property(nameof(IAuditable.CreatedAt)).IsModified = false;
                    entry.Property(nameof(IAuditable.CreatedBy)).IsModified = false;
                    break;
            }
        }
    }
}

/// <summary>Turns a delete of an S-entity into an update that flags the row (marker S).</summary>
internal static class SoftDeleter
{
    public static void Apply(ChangeTracker tracker, int? userId, DateTime now)
    {
        foreach (var entry in tracker.Entries<ISoftDelete>().Where(e => e.State == EntityState.Deleted))
        {
            entry.State = EntityState.Modified;
            foreach (var property in entry.Properties)
            {
                property.IsModified = false;
            }

            SetModified(entry, nameof(ISoftDelete.IsDeleted), true);
            SetModified(entry, nameof(ISoftDelete.DeletedAt), now);
            SetModified(entry, nameof(ISoftDelete.DeletedBy), userId);
            if (entry.Entity is IAuditable)
            {
                SetModified(entry, nameof(IAuditable.UpdatedAt), now);
                SetModified(entry, nameof(IAuditable.UpdatedBy), userId);
            }
        }
    }

    private static void SetModified(EntityEntry entry, string property, object? value)
    {
        var p = entry.Property(property);
        p.CurrentValue = value;
        p.IsModified = true;
    }
}

/// <summary>PostgreSQL has no rowversion: a new random one each time a row is written, compared when it is written again.</summary>
internal static class RowVersionStamper
{
    public static void Apply(ChangeTracker tracker)
    {
        foreach (var entry in tracker.Entries<IHasRowVersion>().Where(e => e.State is EntityState.Added or EntityState.Modified))
        {
            entry.Property(nameof(IHasRowVersion.RowVersion)).CurrentValue = System.Security.Cryptography.RandomNumberGenerator.GetBytes(8);
        }
    }
}
