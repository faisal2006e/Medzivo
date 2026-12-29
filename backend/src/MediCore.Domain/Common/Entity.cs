namespace MediCore.Domain.Common;

/// <summary>Base class for every persisted entity. Keys are database-generated.</summary>
public abstract class Entity<TId>
    where TId : struct
{
    public TId Id { get; protected set; }
}

/// <summary>Marker A — CreatedAt/By and UpdatedAt/By are filled by a SaveChanges interceptor, never by callers.</summary>
public interface IAuditable
{
    DateTime CreatedAt { get; }
    int? CreatedBy { get; }
    DateTime? UpdatedAt { get; }
    int? UpdatedBy { get; }
}

/// <summary>Marker S — deleting sets IsDeleted instead of removing the row; a global query filter hides it.</summary>
public interface ISoftDelete
{
    bool IsDeleted { get; }
    DateTime? DeletedAt { get; }
    int? DeletedBy { get; }
}

/// <summary>Marker V — optimistic concurrency through a PostgreSQL's xmin (409 on conflict).</summary>
public interface IHasRowVersion
{
    byte[] RowVersion { get; }
}

public abstract class AuditableEntity<TId> : Entity<TId>, IAuditable
    where TId : struct
{
    public DateTime CreatedAt { get; private set; }
    public int? CreatedBy { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public int? UpdatedBy { get; private set; }
}
