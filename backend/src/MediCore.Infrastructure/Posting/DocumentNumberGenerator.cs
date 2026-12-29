using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Settings;
using MediCore.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Infrastructure.Posting;

/// <summary>
/// Gap-free document numbers (BR-34). One statement increments the sequence row and
/// returns the number it held; the row's exclusive lock is held until the surrounding
/// transaction ends, so concurrent saves serialise on it and a rollback gives the number back.
/// </summary>
public sealed class DocumentNumberGenerator(AppDbContext db, IBusinessClock clock) : IDocumentNumberGenerator
{
    public async Task<string> NextAsync(SequenceKind type, CancellationToken cancellationToken = default) =>
        (await NextBlockAsync(type, 1, cancellationToken))[0];

    public async Task<IReadOnlyList<string>> NextBlockAsync(SequenceKind type, int count, CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(count, 1);
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException(
                "Document numbers must be allocated inside the transaction that saves the document; otherwise a failed save leaves a gap.");
        }

        var documentType = (short)type;
        var rows = await db.Database
            .SqlQuery<SequenceRow>($"""
                UPDATE "DocumentSequences"
                SET "NextNumber" = "NextNumber" + {count}
                WHERE "DocumentType" = {documentType}
                RETURNING "NextNumber" - {count} AS "Number", "Prefix"::text AS "Prefix", "Padding"
                """)
            .ToListAsync(cancellationToken);

        var row = rows.SingleOrDefault()
            ?? throw new InvalidOperationException($"No document sequence is configured for {type}. The startup seeder creates one per document type.");

        var year = (await clock.TodayAsync(cancellationToken)).Year;
        return Enumerable.Range(0, count).Select(offset => DocumentSequence.Format(row.Prefix, (byte)row.Padding, row.Number + offset, year)).ToList();
    }

    private sealed record SequenceRow(long Number, string Prefix, short Padding);
}
