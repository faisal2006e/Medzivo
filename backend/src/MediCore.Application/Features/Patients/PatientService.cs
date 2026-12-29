using MediCore.Application.Common.Files;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Settings;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Patients;

/// <summary>The patient registry: finding, registering and identifying people. What is clinical about them is elsewhere.</summary>
public sealed class PatientService(
    IAppDbContext db,
    IDocumentNumberGenerator numbers,
    IPrivateFileStorage files,
    IFileLinks links,
    ICurrentUser user,
    IUserSessionCache sessions,
    IPasswordHasher hasher,
    RecordKeeper records)
{
    public const int MaxPhotoBytes = 3 * 1024 * 1024;

    public async Task<PatientDto> GetAsync(int id, CancellationToken cancellationToken = default)
    {
        var patient = await db.Patients.AsNoTracking().SingleOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw NotFoundException.For("Patient", id);
        var branch = await db.Branches.Where(b => b.Id == patient.BranchId).Select(b => b.Name).SingleOrDefaultAsync(cancellationToken);
        var now = records.Now;
        var until = await db.EmergencyAccesses
            .Where(e => e.UserId == user.UserId && e.PatientId == id && e.ExpiresAt > now)
            .MaxAsync(e => (DateTime?)e.ExpiresAt, cancellationToken);
        await records.OpenedAsync(id, "Patient", id, null, cancellationToken);
        return new PatientDto(
            patient.Id, patient.Code, patient.FullName, patient.DateOfBirth, patient.Gender, patient.BloodGroup, patient.Phone, patient.Email, patient.NationalId,
            patient.Address, patient.City, patient.EmergencyContactName, patient.EmergencyContactPhone, patient.EmergencyContactRelation, patient.BranchId, branch,
            patient.Notes, patient.AllowEmail, patient.AllowSms, patient.IsActive, patient.CreatedAt, RowVersions.Encode(patient.RowVersion))
        {
            PhotoUrl = patient.PhotoPath is null ? null : links.Url(new FileLink(LinkedFile.PatientPhoto, id, user.UserId, id, now.AddMinutes(10))),
            EmergencyUntil = until,
        };
    }

    public async Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var query = db.Patients.AsNoTracking();
        var ids = request.ParseIds();
        if (ids.Count > 0)
        {
            query = query.Where(p => ids.Contains(p.Id));
        }
        else
        {
            query = request.IncludeInactive ? query : query.Where(p => p.IsActive);
            if (request.Term is { } term)
            {
                query = query.Where(p => p.FullName.Contains(term) || p.Code.Contains(term) || p.Phone!.Contains(term) || p.NationalId!.Contains(term));
            }
        }

        var ordered = query.OrderBy(p => p.FullName).ThenBy(p => p.Id).Select(p => new { p.Id, p.FullName, p.Code, p.Phone, p.DateOfBirth, p.IsActive });
        return await Lookup.PageAsync(
            ordered,
            ids.Count > 0 ? request with { Page = 1, PageSize = LookupRequest.MaxPageSize } : request,
            p => new LookupItem(Lookup.Id(p.Id), p.FullName, p.Code, string.Join(" · ", new[] { p.DateOfBirth?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), p.Phone }.OfType<string>()), !p.IsActive),
            cancellationToken);
    }

    public async Task<PatientDto> CreateAsync(SavePatientRequest request, CancellationToken cancellationToken = default)
    {
        if (!request.ConfirmedNew)
        {
            await EnsureNotRegisteredAsync(request, cancellationToken);
        }

        await EnsureBranchAsync(request.BranchId, null, cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var patient = new Patient(await numbers.NextAsync(SequenceKind.Patient, cancellationToken), request.ToDetails());
        patient.SetPreferences(request.AllowEmail, request.AllowSms);
        db.Patients.Add(patient);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(patient.Id, cancellationToken);
    }

    public async Task<PatientDto> UpdateAsync(int id, SavePatientRequest request, CancellationToken cancellationToken = default)
    {
        var patient = await FindAsync(id, cancellationToken);
        db.ExpectRowVersion(patient, request.RowVersion);
        await EnsureBranchAsync(request.BranchId, patient.BranchId, cancellationToken);
        patient.Update(request.ToDetails());
        patient.SetPreferences(request.AllowEmail, request.AllowSms);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<PatientDto> SetActiveAsync(int id, bool active, CancellationToken cancellationToken = default)
    {
        (await FindAsync(id, cancellationToken)).SetActive(active);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var patient = await FindAsync(id, cancellationToken);

        // Every branch's records count here, not only those the caller may read — and no more is said than that there are some.
        var used = await db.Encounters.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken)
            || await db.Prescriptions.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken)
            || await db.LabOrders.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken)
            || await db.ClinicalDocuments.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken)
            || await db.VitalSets.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken)
            || await db.Appointments.IgnoreQueryFilters().AnyAsync(e => e.PatientId == id, cancellationToken);
        if (used)
        {
            throw new BusinessRuleException(ErrorCodes.InUse, "This patient has records, so they cannot be removed. Make them inactive instead.");
        }

        db.Patients.Remove(patient);
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task<PatientDto> SetPhotoAsync(int id, Stream content, long length, CancellationToken cancellationToken = default)
    {
        var patient = await FindAsync(id, cancellationToken);
        var (buffer, extension) = await Uploads.ReadImageAsync(content, length, MaxPhotoBytes, cancellationToken);
        await using (buffer)
        {
            var path = await files.SaveAsync(buffer, "patients", extension, cancellationToken);
            await ReplacePhotoAsync(patient, path, cancellationToken);
        }

        return await GetAsync(id, cancellationToken);
    }

    public async Task<PatientDto> RemovePhotoAsync(int id, CancellationToken cancellationToken = default)
    {
        await ReplacePhotoAsync(await FindAsync(id, cancellationToken), null, cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    /* ── Consents ─────────────────────────────────────────────────────────── */

    public async Task<IReadOnlyList<ConsentDto>> ConsentsAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        return await db.PatientConsents.AsNoTracking().Where(c => c.PatientId == patientId).OrderByDescending(c => c.GivenAt)
            .Select(c => new ConsentDto(c.Id, c.Type, c.GivenBy, c.Notes, c.GivenAt, c.WithdrawnAt, c.WithdrawnReason))
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<ConsentDto>> GiveConsentAsync(int patientId, GiveConsentRequest request, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        db.PatientConsents.Add(new PatientConsent(patientId, request.Type, request.GivenBy, request.Notes, records.Now));
        await db.SaveChangesAsync(cancellationToken);
        return await ConsentsAsync(patientId, cancellationToken);
    }

    public async Task<IReadOnlyList<ConsentDto>> WithdrawConsentAsync(int patientId, int consentId, string reason, CancellationToken cancellationToken = default)
    {
        var consent = await db.PatientConsents.SingleOrDefaultAsync(c => c.Id == consentId && c.PatientId == patientId, cancellationToken)
            ?? throw NotFoundException.For("Consent", consentId);
        consent.Withdraw(reason, records.Now);
        await db.SaveChangesAsync(cancellationToken);
        if (consent.Type == ConsentType.PortalAccess && !await HasPortalConsentAsync(patientId, cancellationToken))
        {
            await EndPortalSessionsAsync(patientId, cancellationToken);
        }

        return await ConsentsAsync(patientId, cancellationToken);
    }

    /* ── Emergency access ─────────────────────────────────────────────────── */

    /// <summary>Opens this patient's records at every branch to the caller for an hour, with the reason they gave (spec §15).</summary>
    public async Task<PatientDto> OpenInEmergencyAsync(int patientId, string reason, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        db.EmergencyAccesses.Add(new EmergencyAccess(records.UserId, patientId, reason, records.Now));
        records.Note(patientId, AccessActions.Emergency, "Patient", patientId, null, reason.Trim());
        await db.SaveChangesAsync(cancellationToken);
        sessions.Invalidate(records.UserId);
        return await GetAsync(patientId, cancellationToken);
    }

    /* ── The portal ───────────────────────────────────────────────────────── */

    public async Task<PortalAccessDto> PortalAsync(int patientId, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        var account = await db.PortalAccounts.AsNoTracking().SingleOrDefaultAsync(a => a.PatientId == patientId, cancellationToken);
        return new PortalAccessDto(account is not null, account?.IsActive ?? false, account?.Login, account?.LastLoginAt, await HasPortalConsentAsync(patientId, cancellationToken));
    }

    public async Task<PortalPasswordDto> IssuePortalAsync(int patientId, string login, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(patientId, cancellationToken);
        if (!await HasPortalConsentAsync(patientId, cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "Record the patient's consent to portal access first.");
        }

        var password = OneTimePasswords.New();
        var account = await db.PortalAccounts.SingleOrDefaultAsync(a => a.PatientId == patientId, cancellationToken);
        if (account is null)
        {
            db.PortalAccounts.Add(new PortalAccount(patientId, login, hasher.Hash(password)));
        }
        else
        {
            account.Reissue(login, hasher.Hash(password));
        }

        await db.SaveChangesAsync(cancellationToken);
        await EndPortalSessionsAsync(patientId, cancellationToken);
        return new PortalPasswordDto(login.Trim(), password);
    }

    public async Task<PortalAccessDto> ClosePortalAsync(int patientId, CancellationToken cancellationToken = default)
    {
        var account = await db.PortalAccounts.SingleOrDefaultAsync(a => a.PatientId == patientId, cancellationToken) ?? throw new NotFoundException("This patient has no portal account.");
        account.SetActive(false);
        await db.SaveChangesAsync(cancellationToken);
        await EndPortalSessionsAsync(patientId, cancellationToken);
        return await PortalAsync(patientId, cancellationToken);
    }

    private Task<bool> HasPortalConsentAsync(int patientId, CancellationToken cancellationToken) =>
        db.PatientConsents.AnyAsync(c => c.PatientId == patientId && c.Type == ConsentType.PortalAccess && c.WithdrawnAt == null, cancellationToken);

    private Task<int> EndPortalSessionsAsync(int patientId, CancellationToken cancellationToken) =>
        db.PortalSessions.Where(s => s.Account.PatientId == patientId).ExecuteDeleteAsync(cancellationToken);

    /* ── Small pieces ─────────────────────────────────────────────────────── */

    private async Task<Patient> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.Patients.SingleOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw NotFoundException.For("Patient", id);

    private async Task ReplacePhotoAsync(Patient patient, string? path, CancellationToken cancellationToken)
    {
        var previous = patient.PhotoPath;
        patient.SetPhoto(path);
        await db.SaveChangesAsync(cancellationToken);
        if (previous is not null)
        {
            await files.DeleteAsync(previous, cancellationToken);
        }
    }

    /// <summary>Two records for one person split their history: the likely matches are shown before a second is made.</summary>
    private async Task EnsureNotRegisteredAsync(SavePatientRequest request, CancellationToken cancellationToken)
    {
        var name = request.FullName.Trim();
        var phone = Text.Clean(request.Phone);
        var nationalId = Text.Clean(request.NationalId);
        var born = request.DateOfBirth;
        var matches = await db.Patients.AsNoTracking()
            .Where(p => (nationalId != null && p.NationalId == nationalId)
                || (p.FullName == name && ((born != null && p.DateOfBirth == born) || (phone != null && p.Phone == phone))))
            .OrderBy(p => p.Id).Take(5)
            .Select(p => new { p.Id, p.Code, p.FullName, p.DateOfBirth, p.Phone })
            .ToListAsync(cancellationToken);
        if (matches.Count > 0)
        {
            throw new ConflictException(ErrorCodes.Duplicate, "Somebody like this is already registered.", new Dictionary<string, object?> { ["matches"] = matches });
        }
    }

    private async Task EnsureBranchAsync(int? branchId, int? current, CancellationToken cancellationToken)
    {
        if (branchId is { } id && id != current && !await db.Branches.AnyAsync(b => b.Id == id && b.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("branchId", "The selected branch does not exist or is inactive.");
        }
    }
}

/// <summary>Uploads are what their first bytes say they are, whatever they are called.</summary>
public static class Uploads
{
    public static async Task<(MemoryStream Content, string Extension)> ReadImageAsync(Stream content, long length, int maxBytes, CancellationToken cancellationToken)
    {
        var buffer = await ReadAsync(content, length, maxBytes, cancellationToken);
        var extension = ImageSniffer.ExtensionOf(buffer.GetBuffer().AsSpan(0, (int)buffer.Length));
        return extension is null ? throw ValidationFailedException.ForField("file", "Only JPEG, PNG or WebP images are accepted.") : (buffer, extension);
    }

    public static async Task<(MemoryStream Content, string Extension)> ReadDocumentAsync(Stream content, long length, int maxBytes, CancellationToken cancellationToken)
    {
        var buffer = await ReadAsync(content, length, maxBytes, cancellationToken);
        var bytes = buffer.GetBuffer().AsSpan(0, (int)buffer.Length);
        var extension = bytes.StartsWith("%PDF-"u8) ? ".pdf" : ImageSniffer.ExtensionOf(bytes);
        return extension is null ? throw ValidationFailedException.ForField("file", "Only PDF, JPEG, PNG or WebP files are accepted.") : (buffer, extension);
    }

    private static async Task<MemoryStream> ReadAsync(Stream content, long length, int maxBytes, CancellationToken cancellationToken)
    {
        if (length <= 0 || length > maxBytes)
        {
            throw ValidationFailedException.ForField("file", $"The file must be between 1 byte and {maxBytes / 1024 / 1024} MB.");
        }

        var buffer = new MemoryStream((int)length);
        await content.CopyToAsync(buffer, cancellationToken);
        buffer.Position = 0;
        return buffer;
    }
}
