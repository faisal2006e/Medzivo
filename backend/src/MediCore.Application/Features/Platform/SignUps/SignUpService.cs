using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MediCore.Application.Features.Platform.SignUps;

/// <summary>What someone fills in on the website to ask for a clinic.</summary>
public sealed record SignUpRequest(string Code, string BusinessName, string ContactName, string Email, string? Phone, int? PlanId);

/// <summary>
/// What the website is told. Deliberately the same whatever happened: an address that already signed
/// up, a mistyped one, a real one — all get "look in your inbox", so the form never says who Medzivo
/// has heard from.
/// </summary>
public sealed record SignUpAsked(string Email);

/// <summary>What the link opens onto: the clinic, and the one-time password, shown once.</summary>
public sealed record SignUpDone(string Code, string Address, string Username, string OneTimePassword, bool Emailed);

/// <summary>A plan as the website shows it.</summary>
public sealed record PricedPlanDto(int Id, string Name, decimal MonthlyPrice, int? MaxBranches, int? MaxDoctors, int? MaxUsers, string? Description);

/// <summary>The website's price list: what is on offer now, and how long the trial is.</summary>
public sealed record PriceListDto(string Currency, int TrialDays, IReadOnlyList<PricedPlanDto> Plans);

/// <summary>A sign-up as the admin portal lists it.</summary>
public sealed record SignUpDto(
    long Id,
    string Code,
    string BusinessName,
    string ContactName,
    string Email,
    string? Phone,
    int PlanId,
    string PlanName,
    DateTime AskedAt,
    DateTime ExpiresAt,
    SignUpStatus Status,
    DateTime? DecidedAt,
    int? ClinicId,
    string? Reason);

/// <summary>
/// Self sign-up: someone types their clinic's name on medzivo.net, proves the address
/// they gave, and the clinic is made.
///
/// <para>
/// <b>Nothing exists until the address is proved.</b> The form writes one row and sends one email;
/// the link in that email is what creates the clinic, the database and the trial. So a form filled in
/// with someone else's address, or a bot's, costs Medzivo a row and nothing more — no subdomain
/// taken, no database, no account.
/// </para>
///
/// <para>
/// It is off until Medzivo switches it on (Settings), and off is the state a fresh installation is
/// in. With no mailbox set up it stays off, because the link could not be sent.
/// </para>
/// </summary>
public sealed class SignUpService(
    IPlatformDbContext db,
    ClinicService clinics,
    IPlatformMail mail,
    IPlatformAudit audit,
    IOptions<PlatformOptions> options,
    TimeProvider time)
{
    /// <summary>What one address may ask for in a day, however many codes it tries.</summary>
    public const int PerEmailPerDay = 3;

    private const int HistorySize = 50;

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>What the website charges: read from the plans, so a price is changed in one place.</summary>
    public async Task<PriceListDto> PricesAsync(CancellationToken cancellationToken = default)
    {
        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken) ?? new PlatformSettings("PKR", 14, 7, null);
        var plans = await db.Plans.AsNoTracking().Where(p => p.IsActive).OrderBy(p => p.SortOrder).ThenBy(p => p.Id)
            .Select(p => new PricedPlanDto(p.Id, p.Name, p.MonthlyPrice, p.MaxBranches, p.MaxDoctors, p.MaxUsers, p.Description))
            .ToListAsync(cancellationToken);
        return new PriceListDto(settings.Currency, settings.DefaultTrialDays, plans);
    }

    /// <summary>Whether the website should show the form at all.</summary>
    public async Task<bool> IsOpenAsync(CancellationToken cancellationToken = default)
    {
        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken);
        return settings?.SignUpOpen == true && await mail.IsOnAsync(cancellationToken);
    }

    /// <summary>
    /// The form. Writes the row, sends the link, and says the same thing however it went — except
    /// for the things the person can fix themselves: a bad code, or a plan that is not on offer.
    /// </summary>
    public async Task<SignUpAsked> AskAsync(SignUpRequest request, string? fromIp, CancellationToken cancellationToken = default)
    {
        if (!await IsOpenAsync(cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Medzivo is not taking sign-ups at the moment. Please get in touch instead.");
        }

        var code = ClinicCode.Normalize(request.Code);
        if (ClinicCode.Problem(code) is { } problem)
        {
            throw ClinicCode.Reserved.Contains(code)
                ? new ConflictException(ErrorCodes.ClinicCodeTaken, problem, fields: new Dictionary<string, string[]> { ["code"] = [problem] })
                : ValidationFailedException.ForField("code", problem);
        }

        var email = request.Email.Trim().ToLowerInvariant();
        var now = Now;
        if (await db.SignUps.CountAsync(s => s.Email == email && s.AskedAt > now.AddDays(-1), cancellationToken) >= PerEmailPerDay)
        {
            throw new BusinessRuleException(ErrorCodes.RateLimited, "That address has asked for a few clinics today already. Try again tomorrow, or get in touch.");
        }

        var plan = await PlanAsync(request.PlanId, cancellationToken);
        await EnsureFreeAsync(code, now, cancellationToken);

        var token = NewToken();
        var signUp = new SignUp(code, request.BusinessName, request.ContactName, email, request.Phone, plan.Id, Hash(token), fromIp, now);
        db.SignUps.Add(signUp);
        audit.Log(PlatformAuditActions.SignUpAsked, details: new { signUp.Code, signUp.BusinessName, signUp.Email, plan = plan.Name });
        await db.SaveChangesAsync(cancellationToken);

        var sent = await mail.SendSignUpLinkAsync(signUp, Link(token), cancellationToken);
        if (!sent.Sent)
        {
            // The row stays: Medzivo can see who tried and why nothing reached them.
            audit.Log(PlatformAuditActions.SignUpLinkFailed, details: new { signUp.Code, signUp.Email, sent.Message });
            await db.SaveChangesAsync(cancellationToken);
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Medzivo could not send the email just now. Please try again shortly, or get in touch.");
        }

        return new SignUpAsked(email);
    }

    /// <summary>
    /// The link. Makes the clinic, and tells the new owner and Medzivo. The one-time password is shown
    /// on the page as well as emailed: the person is standing there, and the email may be slow.
    /// </summary>
    public async Task<SignUpDone> VerifyAsync(string token, CancellationToken cancellationToken = default)
    {
        var hash = Hash(token);
        var now = Now;
        var signUp = await db.SignUps.SingleOrDefaultAsync(s => s.TokenHash == hash, cancellationToken)
            ?? throw new BusinessRuleException(ErrorCodes.InvalidCode, "This link has been used already, or it has run out. Sign up again and we will send another.");
        if (!signUp.IsWaiting(now))
        {
            throw new BusinessRuleException(ErrorCodes.InvalidCode, "This link has been used already, or it has run out. Sign up again and we will send another.");
        }

        await EnsureFreeAsync(signUp.Code, now, cancellationToken, signUp.Id);

        var created = await clinics.CreateAsync(
            new NewClinicRequest(
                signUp.Code,
                signUp.BusinessName,
                signUp.PlanId,
                TrialDays: null,
                signUp.ContactName,
                signUp.Email,
                signUp.Phone,
                Notes: $"Signed up on the website, {signUp.AskedAt:yyyy-MM-dd HH:mm} UTC."),
            cancellationToken);

        signUp.Created(created.Clinic.Id, now);
        audit.Log(PlatformAuditActions.SignUpCreated, details: new { signUp.Code, signUp.Email, clinicId = created.Clinic.Id });
        await db.SaveChangesAsync(cancellationToken);

        var emailed = await mail.SendClinicReadyAsync(signUp, created.Address, created.AdminUsername, created.OneTimePassword, cancellationToken);
        await mail.SendNewClinicNoticeAsync(signUp, created.Address, cancellationToken);
        return new SignUpDone(signUp.Code, created.Address, created.AdminUsername, created.OneTimePassword, emailed.Sent);
    }

    // ── The admin portal's side ───────────────────────────────────────────────

    /// <summary>Everyone who has asked, newest first — including the ones nobody came back for.</summary>
    public async Task<IReadOnlyList<SignUpDto>> ListAsync(CancellationToken cancellationToken = default) =>
        await Project(db.SignUps.AsNoTracking().OrderByDescending(s => s.Id).Take(HistorySize)).ToListAsync(cancellationToken);

    /// <summary>Medzivo turns one away: its link stops working and the address is free again.</summary>
    public async Task<SignUpDto> RefuseAsync(long id, string reason, CancellationToken cancellationToken = default)
    {
        var signUp = await db.SignUps.SingleOrDefaultAsync(s => s.Id == id, cancellationToken) ?? throw NotFoundException.For("Sign-up", id);
        signUp.Refuse(reason, Now);
        audit.Log(PlatformAuditActions.SignUpRefused, details: new { signUp.Code, signUp.Email, reason });
        await db.SaveChangesAsync(cancellationToken);
        return (await Project(db.SignUps.AsNoTracking().Where(s => s.Id == id)).ToListAsync(cancellationToken))[0];
    }

    /// <summary>The hourly check: links nobody opened stop waiting, and their addresses are free again.</summary>
    public async Task<int> CloseOverdueAsync(CancellationToken cancellationToken = default)
    {
        var now = Now;
        var stale = await db.SignUps.Where(s => s.Status == SignUpStatus.Waiting && s.ExpiresAt <= now).ToListAsync(cancellationToken);
        foreach (var signUp in stale)
        {
            signUp.Expire(now);
        }

        if (stale.Count > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
        }

        return stale.Count;
    }

    // ── Shared ───────────────────────────────────────────────────────────────

    /// <summary>The plan a sign-up lands on: the one asked for, else the cheapest on offer.</summary>
    private async Task<Plan> PlanAsync(int? planId, CancellationToken cancellationToken)
    {
        if (planId is { } wanted)
        {
            return await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == wanted && p.IsActive, cancellationToken)
                ?? throw ValidationFailedException.ForField("planId", "Choose a plan that is on offer.");
        }

        return await db.Plans.AsNoTracking().Where(p => p.IsActive).OrderBy(p => p.SortOrder).ThenBy(p => p.Id).FirstOrDefaultAsync(cancellationToken)
            ?? throw new BusinessRuleException(ErrorCodes.InvalidState, "Medzivo has no plan to start a clinic on.");
    }

    /// <summary>A code is free when no clinic has it and nobody else is still holding it.</summary>
    private async Task EnsureFreeAsync(string code, DateTime now, CancellationToken cancellationToken, long? except = null)
    {
        if (await db.Clinics.AnyAsync(s => s.Code == code, cancellationToken))
        {
            throw new ConflictException(
                ErrorCodes.ClinicCodeTaken,
                $"{code}.{options.Value.BaseDomain} is taken. Try another address.",
                fields: new Dictionary<string, string[]> { ["code"] = ["That address is taken."] });
        }

        var held = await db.SignUps.AnyAsync(
            s => s.Code == code && s.Status == SignUpStatus.Waiting && s.ExpiresAt > now && (except == null || s.Id != except),
            cancellationToken);
        if (held)
        {
            throw new ConflictException(
                ErrorCodes.ClinicCodeTaken,
                $"Somebody asked for {code}.{options.Value.BaseDomain} in the last couple of days. Try another address.",
                fields: new Dictionary<string, string[]> { ["code"] = ["That address is being set up."] });
        }
    }

    private string Link(string token) =>
        $"{options.Value.SiteAddress}/welcome#token={token}";

    /// <summary>256 random bits, as a support link's code is.</summary>
    private static string NewToken() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));

    private static string Hash(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    private IQueryable<SignUpDto> Project(IQueryable<SignUp> signUps) =>
        from signUp in signUps
        join plan in db.Plans.AsNoTracking() on signUp.PlanId equals plan.Id
        select new SignUpDto(
            signUp.Id,
            signUp.Code,
            signUp.BusinessName,
            signUp.ContactName,
            signUp.Email,
            signUp.Phone,
            plan.Id,
            plan.Name,
            signUp.AskedAt,
            signUp.ExpiresAt,
            signUp.Status,
            signUp.DecidedAt,
            signUp.ClinicId,
            signUp.Reason);
}
