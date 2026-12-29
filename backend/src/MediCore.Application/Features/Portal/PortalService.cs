using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.Patients;
using MediCore.Application.Features.Printing;
using MediCore.Domain.Audit;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Portal;

/// <summary>The patient this request is signed in as, set by the portal's own authentication.</summary>
public interface ICurrentPatient
{
    int? PatientId { get; }
    int? AccountId { get; }
}

public sealed record PortalLogin(string Login, string Password);

public sealed record PortalChangePassword(string CurrentPassword, string NewPassword);

public sealed record PortalMeDto(string FullName, string Code, DateOnly? DateOfBirth, string? Phone, string? Email, string? Address, string? City, bool AllowEmail, bool AllowSms, bool MustChangePassword, string ClinicName, PasswordPolicyDto Password);

public sealed record SavePortalContact(string? Phone, string? Email, string? Address, string? City, bool AllowEmail, bool AllowSms);

public sealed record PortalRecordDto(string Kind, int Id, DateTime At, string Title, string? Detail, string? DoctorName);

public sealed record PortalAppointmentDto(int Id, DateTime StartsAt, string DoctorName, string BranchName, AppointmentStatus Status, string? Reason);

public sealed record PortalOverviewDto(IReadOnlyList<PortalAppointmentDto> Appointments, IReadOnlyList<PortalRecordDto> Records);

public sealed class PortalLoginValidator : AbstractValidator<PortalLogin>
{
    public PortalLoginValidator()
    {
        RuleFor(x => x.Login).NotEmpty().MaximumLength(256);
        RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
    }
}

public sealed class PortalChangePasswordValidator : AbstractValidator<PortalChangePassword>
{
    public PortalChangePasswordValidator()
    {
        RuleFor(x => x.CurrentPassword).NotEmpty().MaximumLength(128);
        RuleFor(x => x.NewPassword).NotEmpty().MaximumLength(128);
    }
}

public sealed class SavePortalContactValidator : AbstractValidator<SavePortalContact>
{
    public SavePortalContactValidator()
    {
        RuleFor(x => x.Phone).MaximumLength(30);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(256).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.Address).MaximumLength(500);
        RuleFor(x => x.City).MaximumLength(100);
    }
}

/// <summary>
/// The patient portal (spec §13). Every query names the signed-in patient and asks for released
/// records only; the branch scope is opened to that one patient, so a query that forgot to would
/// still find nobody else's.
/// </summary>
public sealed class PortalService(
    IAppDbContext db, IPasswordHasher hasher, ISettingsService settings, IFileLinks links, IAuditWriter audit, ICurrentPatient current, BranchScope scope, PrintService print, RecordKeeper records)
{
    public static readonly TimeSpan SessionLasts = TimeSpan.FromHours(2);

    /// <summary>
    /// The one answer to a wrong password, an unknown name and a locked account. A different one for the lock would tell
    /// a guesser when the password is right, or that somebody is a patient here.
    /// </summary>
    private const string WrongMessage =
        "Incorrect sign-in name or password. After too many wrong tries, sign-in is locked for a while: try again later, or call your clinic.";

    private const string Module = "Patient portal";

    private int PatientId => current.PatientId ?? throw new AuthenticationFailedException(ErrorCodes.Unauthorized, "Please sign in.");

    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public async Task<(string Token, DateTime ExpiresAt)> LoginAsync(PortalLogin request, CancellationToken cancellationToken = default)
    {
        var now = records.Now;
        var login = request.Login.Trim();
        var account = await db.PortalAccounts.SingleOrDefaultAsync(a => a.Login == login, cancellationToken);
        if (account is null)
        {
            hasher.VerifyAgainstDummy(request.Password);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, WrongMessage);
        }

        // Checked while it is locked too, so that this answer takes no less time than the others.
        var isWrong = hasher.Verify(request.Password, account.PasswordHash) == PasswordCheck.Failed;
        if (isWrong || account.LockedUntil > now)
        {
            // Tries during the lock are written down, but do not make it longer.
            var security = await settings.GetAsync<SecuritySettings>(cancellationToken);
            var (max, until) = (security.MaxFailedLoginAttempts, now.AddMinutes(security.LockoutMinutes));
            await db.PortalAccounts.Where(a => a.Id == account.Id && (a.LockedUntil == null || a.LockedUntil <= now)).ExecuteUpdateAsync(
                s => s.SetProperty(a => a.LockedUntil, a => max > 0 && a.FailedCount + 1 >= max ? until : a.LockedUntil)
                    .SetProperty(a => a.FailedCount, a => max > 0 && a.FailedCount + 1 >= max ? 0 : a.FailedCount + 1),
                cancellationToken);
            Log(AuditActions.LoginFailed, account);
            await db.SaveChangesAsync(cancellationToken);
            throw new AuthenticationFailedException(ErrorCodes.InvalidCredentials, WrongMessage);
        }

        if (!account.IsActive || !await ConsentedAsync(account.PatientId, cancellationToken))
        {
            throw new AuthenticationFailedException(ErrorCodes.AccountInactive, "This account is closed. Please ask the clinic.");
        }

        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        await db.PortalSessions.Where(s => s.AccountId == account.Id && s.ExpiresAt <= now).ExecuteDeleteAsync(cancellationToken);
        db.PortalSessions.Add(new PortalSession(account.Id, Hash(token), now, now + SessionLasts));
        account.SignedIn(now);
        Log(AuditActions.Login, account);
        await db.SaveChangesAsync(cancellationToken);
        return (token, now + SessionLasts);
    }

    /// <summary>Whose session a token is, asked on every request: closing the account or withdrawing consent ends it at once.</summary>
    public async Task<(int AccountId, int PatientId, bool MustChangePassword)?> FindSessionAsync(string token, CancellationToken cancellationToken = default)
    {
        var (hash, now) = (Hash(token), records.Now);
        var found = await db.PortalSessions.AsNoTracking().Where(s => s.TokenHash == hash && s.ExpiresAt > now && s.Account.IsActive && s.Account.Patient.IsActive)
            .Select(s => new { s.AccountId, s.Account.PatientId, s.Account.MustChangePassword }).SingleOrDefaultAsync(cancellationToken);
        if (found is null || !await ConsentedAsync(found.PatientId, cancellationToken))
        {
            return null;
        }

        scope.OpenPatient(found.PatientId);
        return (found.AccountId, found.PatientId, found.MustChangePassword);
    }

    public Task LogoutAsync(string token, CancellationToken cancellationToken = default)
    {
        var hash = Hash(token);
        return db.PortalSessions.Where(s => s.TokenHash == hash).ExecuteDeleteAsync(cancellationToken);
    }

    public async Task<PortalMeDto> MeAsync(CancellationToken cancellationToken = default)
    {
        var p = await db.Patients.AsNoTracking().SingleAsync(x => x.Id == PatientId, cancellationToken);
        var mustChange = await db.PortalAccounts.Where(a => a.Id == current.AccountId).Select(a => a.MustChangePassword).SingleAsync(cancellationToken);
        var security = await settings.GetAsync<SecuritySettings>(cancellationToken);
        return new PortalMeDto(
            p.FullName, p.Code, p.DateOfBirth, p.Phone, p.Email, p.Address, p.City, p.AllowEmail, p.AllowSms, mustChange,
            (await settings.GetAsync<BusinessSettings>(cancellationToken)).Name,
            new PasswordPolicyDto(security.PasswordMinLength, security.PasswordRequiresLetter, security.PasswordRequiresDigit));
    }

    public async Task ChangePasswordAsync(PortalChangePassword request, CancellationToken cancellationToken = default)
    {
        var account = await db.PortalAccounts.SingleAsync(a => a.Id == current.AccountId && a.PatientId == PatientId, cancellationToken);
        if (hasher.Verify(request.CurrentPassword, account.PasswordHash) == PasswordCheck.Failed)
        {
            throw ValidationFailedException.ForField("currentPassword", "The current password is incorrect.");
        }

        if (request.CurrentPassword == request.NewPassword)
        {
            throw ValidationFailedException.ForField("newPassword", "The new password must be different from the current one.");
        }

        PasswordPolicy.EnsureValid("newPassword", request.NewPassword, await settings.GetAsync<SecuritySettings>(cancellationToken), account.Login);
        account.SetPassword(hasher.Hash(request.NewPassword), mustChange: false);
        Log(AuditActions.PasswordChanged, account);
        await db.SaveChangesAsync(cancellationToken);

        // Every session ends, whoever had one: the patient signs in again with the new password.
        await db.PortalSessions.Where(s => s.AccountId == account.Id).ExecuteDeleteAsync(cancellationToken);
    }

    public async Task<PortalMeDto> SaveContactAsync(SavePortalContact request, CancellationToken cancellationToken = default)
    {
        var p = await db.Patients.SingleAsync(x => x.Id == PatientId, cancellationToken);
        p.UpdateContact(request.Phone, request.Email, request.Address, request.City);
        p.SetPreferences(request.AllowEmail, request.AllowSms);
        await db.SaveChangesAsync(cancellationToken);
        return await MeAsync(cancellationToken);
    }

    public async Task<PortalOverviewDto> OverviewAsync(CancellationToken cancellationToken = default)
    {
        var id = PatientId;
        var from = records.Now.AddDays(-1);
        var appointments = await db.Appointments.AsNoTracking().Where(a => a.PatientId == id && a.StartsAt >= from).OrderBy(a => a.StartsAt).Take(20)
            .Select(a => new PortalAppointmentDto(a.Id, a.StartsAt, a.Doctor.DisplayName, db.Branches.Where(b => b.Id == a.BranchId).Select(b => b.Name).FirstOrDefault()!, a.Status, a.Reason))
            .ToListAsync(cancellationToken);
        var items = new List<PortalRecordDto>();
        items.AddRange(await db.Encounters.AsNoTracking().Where(e => e.PatientId == id && e.ReleasedAt != null)
            .Select(e => new PortalRecordDto("consultation", e.Id, e.StartedAt, "Consultation", e.ChiefComplaint, e.Doctor.DisplayName)).ToListAsync(cancellationToken));
        items.AddRange(await db.Prescriptions.AsNoTracking().Where(p => p.PatientId == id && p.ReleasedAt != null)
            .Select(p => new PortalRecordDto("prescription", p.Id, p.SignedAt!.Value, "Prescription", p.Number, p.Doctor.DisplayName)).ToListAsync(cancellationToken));
        items.AddRange(await db.LabOrders.AsNoTracking().Where(o => o.PatientId == id && o.Status == LabOrderStatus.Released && o.ReleasedAt != null)
            .Select(o => new PortalRecordDto("labReport", o.Id, o.ReleasedAt!.Value, "Laboratory report", o.Number, o.Doctor.DisplayName)).ToListAsync(cancellationToken));
        items.AddRange(await db.ClinicalDocuments.AsNoTracking().Where(d => d.PatientId == id && d.ReleasedAt != null)
            .Select(d => new PortalRecordDto("document", d.Id, d.CreatedAt, d.Title, null, null)).ToListAsync(cancellationToken));
        items.AddRange((await db.FollowUps.AsNoTracking().Where(f => f.PatientId == id && (f.Status == FollowUpStatus.Planned || f.Status == FollowUpStatus.Booked))
            .Select(f => new { f.Id, f.CreatedAt, f.DueOn, f.Doctor.DisplayName }).ToListAsync(cancellationToken))
            .Select(f => new PortalRecordDto("followUp", f.Id, f.CreatedAt, "Follow-up", f.DueOn.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), f.DisplayName)));
        records.Note(id, AccessActions.PortalViewed, "Portal");
        await db.SaveChangesAsync(cancellationToken);
        return new PortalOverviewDto(appointments, items.OrderByDescending(i => i.At).ToList());
    }

    /// <summary>One released record, laid out as the clinic prints it. Not released and not theirs answer alike.</summary>
    public async Task<PrintDocumentDto> OpenAsync(string kind, int id, CancellationToken cancellationToken = default)
    {
        var patient = PatientId;
        var allowed = kind switch
        {
            "consultation" => await db.Encounters.AnyAsync(e => e.Id == id && e.PatientId == patient && e.ReleasedAt != null, cancellationToken),
            "prescription" => await db.Prescriptions.AnyAsync(p => p.Id == id && p.PatientId == patient && p.ReleasedAt != null, cancellationToken),
            "labReport" => await db.LabOrders.AnyAsync(o => o.Id == id && o.PatientId == patient && o.Status == LabOrderStatus.Released, cancellationToken),
            "followUp" => await db.FollowUps.AnyAsync(f => f.Id == id && f.PatientId == patient && f.Status != FollowUpStatus.Cancelled, cancellationToken),
            _ => false,
        };
        if (!allowed)
        {
            throw new NotFoundException("There is no such record.");
        }

        return kind switch
        {
            "consultation" => await print.ConsultationAsync(id, patientCopy: true, cancellationToken),
            "prescription" => await print.PrescriptionAsync(id, patientCopy: true, cancellationToken),
            "labReport" => await print.LabReportAsync(id, patientCopy: true, cancellationToken),
            _ => await print.FollowUpAsync(id, patientCopy: true, cancellationToken),
        };
    }

    public async Task<string> DocumentUrlAsync(int id, CancellationToken cancellationToken = default)
    {
        var patient = PatientId;
        if (!await db.ClinicalDocuments.AnyAsync(d => d.Id == id && d.PatientId == patient && d.ReleasedAt != null, cancellationToken))
        {
            throw new NotFoundException("There is no such record.");
        }

        records.Note(patient, AccessActions.PortalViewed, "Document", id);
        await db.SaveChangesAsync(cancellationToken);
        return links.Url(new FileLink(LinkedFile.Document, id, null, patient, records.Now.AddMinutes(5)));
    }

    private Task<bool> ConsentedAsync(int patientId, CancellationToken cancellationToken) =>
        db.PatientConsents.AnyAsync(c => c.PatientId == patientId && c.Type == ConsentType.PortalAccess && c.WithdrawnAt == null, cancellationToken);

    private void Log(string action, PortalAccount account) => audit.Log(new AuditEvent(action, Module)
    {
        EntityName = nameof(PortalAccount),
        RecordId = account.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
        UserName = "patient:" + account.Login,
    });
}
