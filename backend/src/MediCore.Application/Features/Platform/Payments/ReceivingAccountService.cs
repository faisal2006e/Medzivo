using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Platform;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Platform.Payments;

/// <summary>One of Medzivo's bank accounts, as the admin portal lists it.</summary>
public sealed record ReceivingAccountDto(
    int Id,
    string AccountName,
    string BankName,
    string AccountNumber,
    string? Instructions,
    bool IsShown,
    bool HasTransfers,
    string RowVersion);

public sealed record SaveReceivingAccountRequest(string AccountName, string BankName, string AccountNumber, string? Instructions, string? RowVersion);

/// <summary>The admin portal's Payments: the bank accounts clinics may pay into, and which one they are shown.</summary>
public sealed class ReceivingAccountService(IPlatformDbContext db, IPlatformAudit audit, TimeProvider time)
{
    private DateTime Now => time.GetUtcNow().UtcDateTime;

    public async Task<IReadOnlyList<ReceivingAccountDto>> ListAsync(CancellationToken cancellationToken = default)
    {
        var used = await db.PaymentClaims.AsNoTracking().Select(c => c.AccountId).Distinct().ToListAsync(cancellationToken);
        return [.. (await db.ReceivingAccounts.AsNoTracking().OrderBy(a => a.Id).ToListAsync(cancellationToken)).Select(a => ToDto(a, used.Contains(a.Id)))];
    }

    public async Task<ReceivingAccountDto> CreateAsync(SaveReceivingAccountRequest request, CancellationToken cancellationToken = default)
    {
        var account = new ReceivingAccount(request.AccountName, request.BankName, request.AccountNumber, request.Instructions, Now);
        db.ReceivingAccounts.Add(account);
        audit.Log(PlatformAuditActions.ReceivingAccountCreated, details: Details(account));
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(account, false);
    }

    public async Task<ReceivingAccountDto> UpdateAsync(int id, SaveReceivingAccountRequest request, CancellationToken cancellationToken = default)
    {
        var account = await FindAsync(id, cancellationToken);
        if (!string.IsNullOrWhiteSpace(request.RowVersion))
        {
            db.Entry(account).Property(nameof(ReceivingAccount.RowVersion)).OriginalValue = RowVersions.Decode(request.RowVersion);
        }

        var before = Details(account);
        account.Update(request.AccountName, request.BankName, request.AccountNumber, request.Instructions, Now);
        audit.Log(PlatformAuditActions.ReceivingAccountUpdated, details: new { before, after = Details(account) });
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(account, await UsedAsync(id, cancellationToken));
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var account = await FindAsync(id, cancellationToken);
        if (await UsedAsync(id, cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Clinics have paid into this account, so it stays on record. Stop showing it instead.");
        }

        db.ReceivingAccounts.Remove(account);
        audit.Log(PlatformAuditActions.ReceivingAccountDeleted, details: Details(account));
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Shows clinics this account, and no other; or stops showing it.</summary>
    public async Task<ReceivingAccountDto> ShowAsync(int id, bool shown, CancellationToken cancellationToken = default)
    {
        var account = await FindAsync(id, cancellationToken);
        if (account.IsShown != shown)
        {
            if (shown)
            {
                foreach (var other in await db.ReceivingAccounts.Where(a => a.IsShown && a.Id != id).ToListAsync(cancellationToken))
                {
                    other.Show(false, Now);
                }
            }

            account.Show(shown, Now);
            audit.Log(shown ? PlatformAuditActions.ReceivingAccountShown : PlatformAuditActions.ReceivingAccountHidden, details: Details(account));
            await db.SaveChangesAsync(cancellationToken);
        }

        return ToDto(account, await UsedAsync(id, cancellationToken));
    }

    private Task<bool> UsedAsync(int id, CancellationToken cancellationToken) => db.PaymentClaims.AnyAsync(c => c.AccountId == id, cancellationToken);

    private async Task<ReceivingAccount> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.ReceivingAccounts.SingleOrDefaultAsync(a => a.Id == id, cancellationToken) ?? throw NotFoundException.For("Bank account", id);

    private static object Details(ReceivingAccount a) => new { a.AccountName, a.BankName, a.AccountNumber, a.Instructions };

    private static ReceivingAccountDto ToDto(ReceivingAccount a, bool used) =>
        new(a.Id, a.AccountName, a.BankName, a.AccountNumber, a.Instructions, a.IsShown, used, RowVersions.Encode(a.RowVersion));
}
