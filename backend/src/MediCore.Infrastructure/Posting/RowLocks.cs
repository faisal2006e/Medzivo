using MediCore.Application.Common.Posting;
using MediCore.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Infrastructure.Posting;

/// <summary>
/// A single-row <c>SELECT … FOR UPDATE</c> on any document table: held to
/// the end of the transaction, writing nothing. The table and key column come from the EF model,
/// never from input.
/// </summary>
public sealed class RowLocks(AppDbContext db) : IRowLocks
{
    public async Task LockAsync<TEntity>(long id, CancellationToken cancellationToken = default)
        where TEntity : class
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Document locks are taken inside the transaction that changes the document; begin one first.");
        }

        var entity = db.Model.FindEntityType(typeof(TEntity)) ?? throw new InvalidOperationException($"{typeof(TEntity).Name} is not a mapped entity.");
        var table = entity.GetTableName() ?? throw new InvalidOperationException($"{typeof(TEntity).Name} has no table.");
        var key = entity.FindPrimaryKey()?.Properties.SingleOrDefault()?.GetColumnName() ?? throw new InvalidOperationException($"{typeof(TEntity).Name} has no single-column key.");
        var schema = entity.GetSchema();
        var target = schema is null ? $"\"{table}\"" : $"\"{schema}\".\"{table}\"";

#pragma warning disable EF1002 // the identifiers come from the model, the value is a parameter
        await db.Database.ExecuteSqlRawAsync(
            $"SELECT 1 FROM {target} WHERE \"{key}\" = {{0}} FOR UPDATE",
            [id],
            cancellationToken);
#pragma warning restore EF1002
    }
}
