using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Lookups;
using MediCore.Domain.Common;
using MediCore.Domain.People;
using MediCore.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.People;

public sealed class EmployeeService(IAppDbContext db, IDocumentNumberGenerator numbers)
{
    public async Task<EmployeeDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        await db.Employees.AsNoTracking()
            .Where(e => e.Id == id)
            .Select(e => new EmployeeDto(
                e.Id,
                e.Code,
                e.FullName,
                e.Designation,
                e.Phone,
                e.Email,
                e.Address,
                e.HireDate,
                e.BranchId,
                e.Branch != null ? e.Branch.Name : null,
                e.IsActive,
                db.Users.Where(u => u.EmployeeId == e.Id).Select(u => (int?)u.Id).FirstOrDefault(),
                db.Users.Where(u => u.EmployeeId == e.Id).Select(u => u.Username).FirstOrDefault(),
                e.CreatedAt,
                e.UpdatedAt))
            .SingleOrDefaultAsync(cancellationToken)
        ?? throw NotFoundException.For("Employee", id);

    public async Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var query = db.Employees.AsNoTracking();
        var ids = request.ParseIds();
        if (ids.Count > 0)
        {
            var selected = await query.Where(e => ids.Contains(e.Id)).Select(e => new { e.Id, e.FullName, e.Code, e.Designation, e.IsActive }).ToListAsync(cancellationToken);
            return new LookupResult(selected.Select(e => new LookupItem(Lookup.Id(e.Id), e.FullName, e.Code, e.Designation, !e.IsActive)).ToList(), false);
        }

        if (!request.IncludeInactive)
        {
            query = query.Where(e => e.IsActive);
        }

        if (request.Term is { } term)
        {
            query = query.Where(e => e.FullName.Contains(term) || e.Code.Contains(term) || (e.Phone != null && e.Phone.Contains(term)));
        }

        var ordered = query.OrderBy(e => e.FullName).ThenBy(e => e.Id).Select(e => new { e.Id, e.FullName, e.Code, e.Designation, e.IsActive });
        return await Lookup.PageAsync(ordered, request, e => new LookupItem(Lookup.Id(e.Id), e.FullName, e.Code, e.Designation, !e.IsActive), cancellationToken);
    }

    public async Task<EmployeeDto> CreateAsync(SaveEmployeeRequest request, CancellationToken cancellationToken = default)
    {
        await EnsureBranchSelectableAsync(request.BranchId, null, cancellationToken);

        // The number is taken inside the transaction that saves the employee, so a failed save
        // gives it back (gap-free).
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var code = string.IsNullOrWhiteSpace(request.Code)
            ? await numbers.NextAsync(SequenceKind.Employee, cancellationToken)
            : request.Code.Trim();
        await EnsureCodeFreeAsync(code, null, cancellationToken);

        var employee = new Employee(code, request.FullName);
        employee.Update(code, request.FullName, request.Designation, request.Phone, request.Email, request.Address, request.HireDate, request.BranchId);
        db.Employees.Add(employee);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await GetAsync(employee.Id, cancellationToken);
    }

    public async Task<EmployeeDto> UpdateAsync(int id, SaveEmployeeRequest request, CancellationToken cancellationToken = default)
    {
        var employee = await db.Employees.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Employee", id);
        if (string.IsNullOrWhiteSpace(request.Code))
        {
            throw ValidationFailedException.ForField("code", "Code is required.");
        }

        var code = request.Code.Trim();
        await EnsureCodeFreeAsync(code, id, cancellationToken);
        await EnsureBranchSelectableAsync(request.BranchId, employee.BranchId, cancellationToken);
        employee.Update(code, request.FullName, request.Designation, request.Phone, request.Email, request.Address, request.HireDate, request.BranchId);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<EmployeeDto> ActivateAsync(int id, CancellationToken cancellationToken = default)
    {
        var employee = await db.Employees.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Employee", id);
        employee.Activate();
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<EmployeeDto> DeactivateAsync(int id, CancellationToken cancellationToken = default)
    {
        var employee = await db.Employees.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Employee", id);
        employee.Deactivate();
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var employee = await db.Employees.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For("Employee", id);
        if (await db.Users.AnyAsync(u => u.EmployeeId == id, cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.InUse, "This employee is linked to a user account. Unlink or delete the user first.");
        }

        db.Employees.Remove(employee); // soft delete
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task EnsureCodeFreeAsync(string code, int? exceptId, CancellationToken cancellationToken)
    {
        if (await db.Employees.AnyAsync(e => e.Code == code && e.Id != exceptId, cancellationToken))
        {
            throw ConflictException.Duplicate("code", $"The employee code '{code}' is already in use.");
        }
    }

    /// <summary>BR-14: an inactive branch cannot be chosen, but an existing link may stay.</summary>
    private async Task EnsureBranchSelectableAsync(int? branchId, int? currentBranchId, CancellationToken cancellationToken)
    {
        if (branchId is null || branchId == currentBranchId)
        {
            return;
        }

        if (!await db.Branches.AnyAsync(l => l.Id == branchId && l.IsActive, cancellationToken))
        {
            throw ValidationFailedException.ForField("branchId", "The selected branch does not exist or is inactive.");
        }
    }
}
