using System.Text.RegularExpressions;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Posting;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using FluentValidation;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Settings;

/// <summary>
/// One document series (docs/16 §5): how its numbers look and which comes next. <see cref="Example"/>
/// is the next number as it will be printed.
/// </summary>
public sealed record DocumentSequenceDto(SequenceKind DocumentType, string Prefix, byte Padding, long NextNumber, string Example);

/// <summary>A series' new format; <see cref="NextNumber"/> may only move forward (null: unchanged).</summary>
public sealed record UpdateDocumentSequenceRequest(string Prefix, byte Padding, long? NextNumber);

public sealed partial class UpdateDocumentSequenceRequestValidator : AbstractValidator<UpdateDocumentSequenceRequest>
{
    public UpdateDocumentSequenceRequestValidator()
    {
        RuleFor(x => x.Prefix)
            .NotNull()
            .MaximumLength(DocumentSequence.PrefixMaxLength)
            .Must(prefix => prefix is null || PrefixPattern().IsMatch(prefix.Replace(DocumentSequence.YearToken, string.Empty, StringComparison.Ordinal)))
            .WithMessage($"Letters, digits and - / . _ only; {DocumentSequence.YearToken} puts in the year.");
        RuleFor(x => x.Padding).InclusiveBetween((byte)1, DocumentSequence.MaxPadding);
        RuleFor(x => x.NextNumber).InclusiveBetween(1L, 999_999_999_999L).When(x => x.NextNumber is not null);
    }

    [GeneratedRegex("^[A-Za-z0-9/._-]*$")]
    private static partial Regex PrefixPattern();
}

/// <summary>
/// The numbering of every document type (Settings.Update). A change applies to the next document
/// only — numbers already given out never change — and the next number never moves back.
/// </summary>
public sealed class NumberingService(IAppDbContext db, IRowLocks rowLocks, IBusinessClock clock)
{
    public async Task<IReadOnlyList<DocumentSequenceDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var year = (await clock.TodayAsync(cancellationToken)).Year;
        var rows = await db.DocumentSequences.AsNoTracking().OrderBy(s => s.DocumentType).ToListAsync(cancellationToken);
        return rows.Select(s => ToDto(s, year)).ToList();
    }

    public async Task<DocumentSequenceDto> UpdateAsync(SequenceKind documentType, UpdateDocumentSequenceRequest request, CancellationToken cancellationToken = default)
    {
        if (!Enum.IsDefined(documentType))
        {
            throw new NotFoundException($"There is no document type '{documentType}'.");
        }

        // Locked like the number generator locks it: a sale taking a number meanwhile waits, so
        // "never back" is checked against the number really next.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var id = await db.DocumentSequences.Where(s => s.DocumentType == documentType).Select(s => (int?)s.Id).SingleOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"The {documentType} series has not been set up.");
        await rowLocks.LockAsync<DocumentSequence>(id, cancellationToken);
        var sequence = await db.DocumentSequences.SingleAsync(s => s.Id == id, cancellationToken);
        sequence.UpdateFormat(request.Prefix.Trim(), request.Padding);
        if (request.NextNumber is { } next)
        {
            sequence.MoveNextNumberTo(next);
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return ToDto(sequence, (await clock.TodayAsync(cancellationToken)).Year);
    }

    private static DocumentSequenceDto ToDto(DocumentSequence s, int year) =>
        new(s.DocumentType, s.Prefix, s.Padding, s.NextNumber, DocumentSequence.Format(s.Prefix, s.Padding, s.NextNumber, year));
}
