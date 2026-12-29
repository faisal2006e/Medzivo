namespace MediCore.Application.Common.Posting;

/// <summary>
/// Pessimistic locks on single documents: an update lock on one row, held to the end of the
/// caller's transaction and writing nothing (the row version stays put). Work that reads a
/// document's state and then changes it — returns against a sale or a purchase order — takes the
/// lock first, so two of them run one after the other and the second sees what the first did.
/// </summary>
public interface IRowLocks
{
    /// <summary>Locks the row of <typeparamref name="TEntity"/> with key <paramref name="id"/>; a missing row locks nothing.</summary>
    Task LockAsync<TEntity>(long id, CancellationToken cancellationToken = default)
        where TEntity : class;
}
