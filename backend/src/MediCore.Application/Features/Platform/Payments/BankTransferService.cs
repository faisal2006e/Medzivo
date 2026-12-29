using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform.Payments;

/// <summary>Where a clinic sends the money, as its Subscription page shows it.</summary>
public sealed record BankAccountDto(
    int AccountId,
    string AccountName,
    string BankName,
    string AccountNumber,
    string? Instructions);

/// <summary>What the clinic says it sent, and what became of it.</summary>
public sealed record PaymentClaimDto(
    long Id,
    int ClinicId,
    string ClinicName,
    int AccountId,
    string BankName,
    int PlanId,
    string PlanName,
    decimal Amount,
    DateOnly PaidOn,
    int Months,
    string? Reference,
    string? Note,
    string ClaimedBy,
    DateTime ClaimedAt,
    PaymentClaimStatus Status,
    DateTime? DecidedAt,
    string? DecidedBy,
    string? Decision);

/// <summary>What the clinic fills in when it says it has paid. The slip comes with it, as a file.</summary>
public sealed record ClaimTransferRequest(int PlanId, decimal Amount, DateOnly PaidOn, int Months, string? Reference, string? Note);

/// <summary>A slip, ready to be shown: its bytes and what kind of file it is.</summary>
public sealed record PaymentProof(byte[] Content, string ContentType, string FileName);

/// <summary>
/// Paying Medzivo by bank transfer. The clinic is shown where to send the money, sends it, and says so with the slip.
///
/// <para>
/// <b>Saying is not paying.</b> A claim changes nothing about the clinic while it waits. Medzivo checks
/// its own statement and accepts it — which records a bank transfer payment exactly as typing one in
/// does, and moves the plan and the dates — or refuses it in words the clinic reads.
/// </para>
/// </summary>
public sealed class BankTransferService(
    IPlatformDbContext db,
    IPlatformAudit audit,
    IClinicDirectory directory,
    IClinicProvisioner clinics,
    IPrivateFileStorage files,
    ITenantContext tenant,
    ICurrentUser currentUser,
    ICurrentPlatformUser current,
    TimeProvider time)
{
    /// <summary>A photo of the slip, or a PDF of it.</summary>
    public const int MaxProofBytes = 5 * 1024 * 1024;

    public const string ProofFolder = "payment-proofs";

    private const int HistorySize = 10;

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>The account a clinic is shown, or null when Medzivo is not taking transfers.</summary>
    public async Task<BankAccountDto?> AccountAsync(CancellationToken cancellationToken = default)
    {
        var account = await ShownAsync(cancellationToken);
        return account is null
            ? null
            : new BankAccountDto(account.Id, account.AccountName, account.BankName, account.AccountNumber, account.Instructions);
    }

    /// <summary>What this clinic has said it sent, newest first.</summary>
    public async Task<IReadOnlyList<PaymentClaimDto>> MineAsync(CancellationToken cancellationToken = default)
    {
        var clinicId = tenant.Clinic?.ClinicId ?? throw new NotFoundException("No such endpoint.");
        return await ClaimsAsync(clinicId, HistorySize, cancellationToken);
    }

    /// <summary>
    /// The clinic says it has paid, with the slip. Allowed while read-only: a clinic that owes money is
    /// exactly the one doing this.
    /// </summary>
    public async Task<PaymentClaimDto> ClaimAsync(ClaimTransferRequest request, Stream proof, long length, CancellationToken cancellationToken = default)
    {
        var clinicId = tenant.Clinic?.ClinicId ?? throw new NotFoundException("No such endpoint.");
        var account = await ShownAsync(cancellationToken)
            ?? throw new BusinessRuleException(ErrorCodes.InvalidState, "Medzivo is not taking bank transfers at the moment.");
        var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.PlanId && p.IsActive, cancellationToken)
            ?? throw ValidationFailedException.ForField("planId", "Choose a plan that is on offer.");
        var today = PlatformClock.Today(time);
        if (request.PaidOn > today)
        {
            throw ValidationFailedException.ForField("paidOn", "A transfer cannot be dated in the future.");
        }

        if (await db.PaymentClaims.CountAsync(c => c.ClinicId == clinicId && c.Status == PaymentClaimStatus.Waiting, cancellationToken) >= 3)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Three transfers are already waiting to be checked. Medzivo will answer them first.");
        }

        var path = await SaveProofAsync(proof, length, cancellationToken);
        var claim = new PaymentClaim(
            clinicId,
            account.Id,
            plan.Id,
            request.Amount,
            request.PaidOn,
            request.Months,
            request.Reference,
            request.Note,
            path,
            currentUser.UserName ?? "a user",
            Now);
        try
        {
            db.PaymentClaims.Add(claim);
            var clinic = await db.Clinics.AsNoTracking().SingleOrDefaultAsync(s => s.Id == clinicId, cancellationToken);
            audit.Log(
                PlatformAuditActions.TransferClaimed,
                clinic,
                new { plan = plan.Name, claim.Amount, claim.PaidOn, claim.Months, claim.Reference, account = account.AccountNumber },
                userEmail: $"{clinic?.Code}: {claim.ClaimedBy}");
            await db.SaveChangesAsync(cancellationToken);
        }
        catch
        {
            // The row did not save, so nothing points at the file: do not leave it behind.
            await files.DeleteAsync(path, CancellationToken.None);
            throw;
        }

        return (await ClaimsAsync(clinicId, 1, cancellationToken))[0];
    }

    /// <summary>The slip of the clinic's own claim, for the clinic to look at again.</summary>
    public async Task<PaymentProof> MyProofAsync(long claimId, CancellationToken cancellationToken = default)
    {
        var clinicId = tenant.Clinic?.ClinicId ?? throw new NotFoundException("No such endpoint.");
        var claim = await db.PaymentClaims.AsNoTracking().SingleOrDefaultAsync(c => c.Id == claimId && c.ClinicId == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Transfer", claimId);
        await using var stream = await files.OpenReadAsync(claim.ProofPath, cancellationToken)
            ?? throw new NotFoundException("The slip for this transfer is missing from storage.");
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer, cancellationToken);
        return Proof(claim, buffer.ToArray());
    }

    // ── The admin portal's side ───────────────────────────────────────────────

    /// <summary>Every clinic's transfers still waiting, oldest first: what Medzivo has to check.</summary>
    public async Task<IReadOnlyList<PaymentClaimDto>> WaitingAsync(CancellationToken cancellationToken = default) =>
        await Project(db.PaymentClaims.AsNoTracking().Where(c => c.Status == PaymentClaimStatus.Waiting).OrderBy(c => c.ClaimedAt)).ToListAsync(cancellationToken);

    public Task<IReadOnlyList<PaymentClaimDto>> ForClinicAsync(int clinicId, CancellationToken cancellationToken = default) =>
        ClaimsAsync(clinicId, HistorySize, cancellationToken);

    /// <summary>The slip, read out of wherever that clinic keeps its files.</summary>
    public async Task<PaymentProof> ProofAsync(int clinicId, long claimId, CancellationToken cancellationToken = default)
    {
        var claim = await db.PaymentClaims.AsNoTracking().SingleOrDefaultAsync(c => c.Id == claimId && c.ClinicId == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Transfer", claimId);
        var code = await db.Clinics.AsNoTracking().Where(s => s.Id == clinicId).Select(s => s.Code).SingleOrDefaultAsync(cancellationToken)
            ?? throw NotFoundException.For("Clinic", clinicId);
        var clinic = await directory.FindAsync(code, cancellationToken) ?? throw NotFoundException.For("Clinic", clinicId);
        var content = await clinics.ReadClinicFileAsync(clinic, claim.ProofPath, MaxProofBytes, cancellationToken)
            ?? throw new NotFoundException("The slip for this transfer is missing from storage.");
        return Proof(claim, content);
    }

    /// <summary>
    /// The money was there: the claim becomes a payment of Medzivo's own records — the same one the
    /// portal types in by hand — and the clinic moves to the plan it paid for.
    /// </summary>
    public async Task<PaymentClaimDto> AcceptAsync(int clinicId, long claimId, string? note, CancellationToken cancellationToken = default)
    {
        var (clinic, claim) = await ForDecisionAsync(clinicId, claimId, cancellationToken);

        // Asked before anything is written: the payment must not be recorded by an accept that then fails.
        if (!claim.IsWaiting)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "This transfer has already been answered.");
        }

        var account = await db.ReceivingAccounts.AsNoTracking().SingleOrDefaultAsync(a => a.Id == claim.AccountId, cancellationToken);
        var settings = await db.Settings.AsNoTracking().OrderBy(s => s.Id).FirstOrDefaultAsync(cancellationToken);
        var now = Now;
        var today = PlatformClock.Today(time);
        var planBefore = clinic.PlanId;
        var paidUntilBefore = clinic.PaidUntil;
        var statusBefore = clinic.Status;

        // The payment and the answer are one change: two people accepting at once record one payment.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        if (claim.PlanId != clinic.PlanId && await db.Plans.AnyAsync(p => p.Id == claim.PlanId, cancellationToken))
        {
            clinic.ChangePlan(claim.PlanId);
        }

        clinic.ApplyPayment(claim.PaidOn, claim.Months, today, settings?.GraceDays ?? 7, now);
        var payment = new ClinicPayment(
            clinic.Id,
            claim.Amount,
            claim.PaidOn,
            PaymentMethod.BankTransfer,
            claim.Reference,
            claim.Months,
            $"Transfer claimed by the clinic, checked by Medzivo ({account?.BankName ?? "bank transfer"}).",
            clinic.PaidUntil!.Value,
            now,
            current.UserId,
            current.Email ?? "system");
        db.ClinicPayments.Add(payment);
        await db.SaveChangesAsync(cancellationToken);

        claim.Accept(now, current.Email ?? "system", payment.Id, note);
        audit.Log(PlatformAuditActions.TransferAccepted, clinic, new
        {
            claim.Amount,
            claim.Months,
            claim.Reference,
            plan = new { before = planBefore, after = clinic.PlanId },
            paidUntil = new { before = paidUntilBefore, after = clinic.PaidUntil },
            status = new { before = statusBefore, after = clinic.Status },
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        directory.Forget(clinic.Code);
        return (await ClaimsAsync(clinicId, HistorySize, cancellationToken)).Single(c => c.Id == claimId);
    }

    /// <summary>The money was not there, or not what the clinic says. The reason goes back to the clinic.</summary>
    public async Task<PaymentClaimDto> RefuseAsync(int clinicId, long claimId, string reason, CancellationToken cancellationToken = default)
    {
        var (clinic, claim) = await ForDecisionAsync(clinicId, claimId, cancellationToken);
        claim.Refuse(Now, current.Email ?? "system", reason);
        audit.Log(PlatformAuditActions.TransferRefused, clinic, new { claim.Amount, claim.Reference, reason });
        await db.SaveChangesAsync(cancellationToken);
        return (await ClaimsAsync(clinicId, HistorySize, cancellationToken)).Single(c => c.Id == claimId);
    }

    // ── Shared ───────────────────────────────────────────────────────────────

    private async Task<ReceivingAccount?> ShownAsync(CancellationToken cancellationToken) =>
        await db.ReceivingAccounts.AsNoTracking().Where(a => a.IsShown).OrderBy(a => a.Id).FirstOrDefaultAsync(cancellationToken);

    private async Task<string> SaveProofAsync(Stream proof, long length, CancellationToken cancellationToken)
    {
        if (length <= 0 || length > MaxProofBytes)
        {
            throw ValidationFailedException.ForField("file", $"The slip must be between 1 byte and {MaxProofBytes / 1024 / 1024} MB.");
        }

        using var buffer = new MemoryStream();
        await proof.CopyToAsync(buffer, cancellationToken);
        var bytes = buffer.ToArray();
        if (bytes.Length > MaxProofBytes)
        {
            throw ValidationFailedException.ForField("file", $"The slip must be between 1 byte and {MaxProofBytes / 1024 / 1024} MB.");
        }

        var extension = (bytes.AsSpan().StartsWith("%PDF-"u8) ? ".pdf" : ImageSniffer.ExtensionOf(bytes))
            ?? throw ValidationFailedException.ForField("file", "Only JPEG, PNG or WebP images and PDF files are accepted.");

        buffer.Position = 0;
        return await files.SaveAsync(buffer, ProofFolder, extension, cancellationToken);
    }

    private async Task<(Clinic Clinic, PaymentClaim Claim)> ForDecisionAsync(int clinicId, long claimId, CancellationToken cancellationToken)
    {
        var clinic = await db.Clinics.SingleOrDefaultAsync(s => s.Id == clinicId, cancellationToken) ?? throw NotFoundException.For("Clinic", clinicId);
        var claim = await db.PaymentClaims.SingleOrDefaultAsync(c => c.Id == claimId && c.ClinicId == clinicId, cancellationToken)
            ?? throw NotFoundException.For("Transfer", claimId);
        return (clinic, claim);
    }

    private async Task<IReadOnlyList<PaymentClaimDto>> ClaimsAsync(int clinicId, int take, CancellationToken cancellationToken) =>
        await Project(db.PaymentClaims.AsNoTracking().Where(c => c.ClinicId == clinicId).OrderByDescending(c => c.Id).Take(take)).ToListAsync(cancellationToken);

    private IQueryable<PaymentClaimDto> Project(IQueryable<PaymentClaim> claims) =>
        from claim in claims
        join clinic in db.Clinics.AsNoTracking() on claim.ClinicId equals clinic.Id
        join plan in db.Plans.AsNoTracking() on claim.PlanId equals plan.Id
        join account in db.ReceivingAccounts.AsNoTracking() on claim.AccountId equals account.Id
        select new PaymentClaimDto(
            claim.Id,
            claim.ClinicId,
            clinic.Name,
            account.Id,
            account.BankName,
            plan.Id,
            plan.Name,
            claim.Amount,
            claim.PaidOn,
            claim.Months,
            claim.Reference,
            claim.Note,
            claim.ClaimedBy,
            claim.ClaimedAt,
            claim.Status,
            claim.DecidedAt,
            claim.DecidedBy,
            claim.Decision);

    private static PaymentProof Proof(PaymentClaim claim, byte[] content) => new(
        content,
        FileContentTypes.Of(claim.ProofPath),
        $"transfer-{claim.Id}{Path.GetExtension(claim.ProofPath)}");
}
