using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Documents;

public sealed record LetterDto(
    int Id, int PatientId, string PatientName, int DoctorId, string DoctorName, int? EncounterId, LetterKind Kind, string Recipient, string Subject, string Body, DateOnly WrittenOn,
    DateTime? WithdrawnAt, string? WithdrawnReason);

public sealed record WriteLetterRequest(int PatientId, int? BranchId, int? EncounterId, LetterKind Kind, string Recipient, string Subject, string Body);

public sealed class WriteLetterRequestValidator : AbstractValidator<WriteLetterRequest>
{
    public WriteLetterRequestValidator()
    {
        RuleFor(x => x.PatientId).GreaterThan(0);
        RuleFor(x => x.Kind).IsInEnum();
        RuleFor(x => x.Recipient).NotEmpty().MaximumLength(500);
        RuleFor(x => x.Subject).NotEmpty().MaximumLength(200);
        RuleFor(x => x.Body).NotEmpty().MaximumLength(20_000);
    }
}

public sealed class LetterService(IAppDbContext db, IBusinessClock clock, RecordKeeper records)
{
    public async Task<IReadOnlyList<LetterDto>> ForPatientAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var letters = await Project(db.ClinicalLetters.AsNoTracking().Where(l => l.PatientId == patientId).OrderByDescending(l => l.Id)).ToListAsync(cancellationToken);
        await records.OpenedAsync(patientId, "Letters", null, null, cancellationToken);
        return letters;
    }

    /// <summary>Only a doctor writes one, in their own name.</summary>
    public async Task<LetterDto> WriteAsync(WriteLetterRequest r, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(r.PatientId, cancellationToken);
        var doctor = await records.MyDoctorAsync(cancellationToken) ?? throw new ForbiddenException("Only a doctor writes a letter, in their own name.");
        var visit = await records.VisitAsync(r.EncounterId, r.PatientId, cancellationToken);
        var branchId = await records.BranchAsync(visit?.BranchId ?? r.BranchId, cancellationToken);
        var letter = new ClinicalLetter(r.PatientId, doctor.Id, branchId, visit?.Id, r.Kind, r.Recipient, r.Subject, r.Body, await clock.TodayAsync(cancellationToken));
        db.ClinicalLetters.Add(letter);
        await db.SaveChangesAsync(cancellationToken);
        return await Project(db.ClinicalLetters.Where(l => l.Id == letter.Id)).SingleAsync(cancellationToken);
    }

    public async Task<LetterDto> WithdrawAsync(int id, string reason, CancellationToken cancellationToken = default)
    {
        var letter = await db.ClinicalLetters.SingleOrDefaultAsync(l => l.Id == id, cancellationToken) ?? throw NotFoundException.For("Letter", id);
        await records.RequireOwnAsync(letter.DoctorId, cancellationToken);
        letter.Withdraw(reason, records.Now);
        await db.SaveChangesAsync(cancellationToken);
        return await Project(db.ClinicalLetters.Where(l => l.Id == id)).SingleAsync(cancellationToken);
    }

    private static IQueryable<LetterDto> Project(IQueryable<ClinicalLetter> letters) => letters.Select(l => new LetterDto(
        l.Id, l.PatientId, l.Patient.FullName, l.DoctorId, l.Doctor.DisplayName, l.EncounterId, l.Kind, l.Recipient, l.Subject, l.Body, l.WrittenOn, l.WithdrawnAt, l.WithdrawnReason));
}
