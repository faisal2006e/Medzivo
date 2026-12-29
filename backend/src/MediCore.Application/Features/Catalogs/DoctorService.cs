using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Catalogs;

public sealed class DoctorService(IAppDbContext db, IPrivateFileStorage files, IFileLinks links, ICurrentUser user, ITenantContext tenant, RecordKeeper records)
{
    public const int MaxSignatureBytes = 1024 * 1024;

    public async Task<DoctorDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var d = await db.Doctors.AsNoTracking().Include(x => x.User).SingleOrDefaultAsync(x => x.Id == id, cancellationToken) ?? throw NotFoundException.For("Doctor", id);
        return ToDto(d);
    }

    /// <summary>The caller's own doctor record, or null: what the app opens a doctor's day with.</summary>
    public async Task<DoctorDto?> MineAsync(CancellationToken cancellationToken = default) =>
        await db.Doctors.AsNoTracking().Include(x => x.User).SingleOrDefaultAsync(x => x.UserId == user.UserId, cancellationToken) is { } d ? ToDto(d) : null;

    public Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var ids = request.ParseIds();
        var rows = db.Doctors.AsNoTracking();
        rows = ids.Count > 0 ? rows.Where(d => ids.Contains(d.Id)) : request.IncludeInactive ? rows : rows.Where(d => d.IsActive);
        if (ids.Count == 0 && request.Term is { } term)
        {
            rows = rows.Where(d => d.DisplayName.Contains(term) || d.Speciality!.Contains(term));
        }

        return Lookup.PageAsync(
            rows.OrderBy(d => d.DisplayName).ThenBy(d => d.Id),
            ids.Count > 0 ? request with { Page = 1, PageSize = LookupRequest.MaxPageSize } : request,
            d => new LookupItem(Lookup.Id(d.Id), d.DisplayName, null, d.Speciality, !d.IsActive),
            cancellationToken);
    }

    public async Task<DoctorDto> SaveAsync(int? id, SaveDoctorRequest r, CancellationToken cancellationToken = default)
    {
        if (r.UserId is { } userId)
        {
            if (!await db.Users.AnyAsync(u => u.Id == userId && !u.IsSupport, cancellationToken))
            {
                throw ValidationFailedException.ForField("userId", "That user does not exist.");
            }

            if (await db.Doctors.AnyAsync(d => d.UserId == userId && d.Id != id, cancellationToken))
            {
                throw ConflictException.Duplicate("userId", "That user already signs as another doctor.");
            }
        }

        if (r.LetterPadId is { } pad && !await db.LetterPads.AnyAsync(p => p.Id == pad, cancellationToken))
        {
            throw ValidationFailedException.ForField("letterPadId", "That letter pad does not exist.");
        }

        var details = new DoctorDetails(r.DisplayName, r.Speciality, r.Qualifications, r.RegistrationNumber, r.Phone, r.Email, r.VisitMinutes, r.LetterPadId);
        Doctor doctor;
        if (id is null)
        {
            await EnsureRoomAsync(cancellationToken);
            doctor = db.Doctors.Add(new Doctor(r.UserId, details)).Entity;
        }
        else
        {
            doctor = await FindAsync(id.Value, cancellationToken);
            if (doctor.UserId is { } signer && signer != r.UserId && await db.Encounters.IgnoreQueryFilters().AnyAsync(e => e.DoctorId == id && e.SignedBy == signer, cancellationToken))
            {
                throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "This doctor has signed records under their own user, so the user cannot be changed. Add a new doctor instead.");
            }

            doctor.Update(r.UserId, details);
        }

        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(doctor.Id, cancellationToken);
    }

    public async Task<DoctorDto> SetActiveAsync(int id, bool active, CancellationToken cancellationToken = default)
    {
        var doctor = await FindAsync(id, cancellationToken);
        if (active && !doctor.IsActive)
        {
            await EnsureRoomAsync(cancellationToken);
        }

        doctor.SetActive(active);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    /// <summary>A signature is set by the doctor whose it is, and nobody else (spec §15).</summary>
    public async Task<DoctorDto> SetSignatureAsync(int id, Stream? content, long length, CancellationToken cancellationToken = default)
    {
        var doctor = await FindAsync(id, cancellationToken);
        await records.RequireOwnAsync(id, cancellationToken);
        var previous = doctor.SignaturePath;
        string? path = null;
        if (content is not null)
        {
            var (buffer, extension) = await Uploads.ReadImageAsync(content, length, MaxSignatureBytes, cancellationToken);
            await using (buffer)
            {
                path = await files.SaveAsync(buffer, "signatures", extension, cancellationToken);
            }
        }

        doctor.SetSignature(path);
        await db.SaveChangesAsync(cancellationToken);
        if (previous is not null)
        {
            await files.DeleteAsync(previous, cancellationToken);
        }

        return await GetAsync(id, cancellationToken);
    }

    private async Task<Doctor> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.Doctors.SingleOrDefaultAsync(d => d.Id == id, cancellationToken) ?? throw NotFoundException.For("Doctor", id);

    private async Task EnsureRoomAsync(CancellationToken cancellationToken) =>
        PlanLimits.EnsureRoom(tenant, PlanLimits.Doctors, await db.Doctors.CountAsync(d => d.IsActive, cancellationToken));

    private DoctorDto ToDto(Doctor d) => new(
        d.Id, d.UserId, d.User?.Username, d.DisplayName, d.Speciality, d.Qualifications, d.RegistrationNumber, d.Phone, d.Email, d.VisitMinutes, d.LetterPadId,
        d.SignaturePath is null ? null : links.Url(new FileLink(LinkedFile.Signature, d.Id, user.UserId, null, records.Now.AddMinutes(10))),
        d.IsActive);
}
