using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Security;
using MediCore.Domain.Common;
using MediCore.Domain.Clinics;
using FluentValidation;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Settings;

public sealed record BranchDto(int Id, string Code, string Name, BranchType Type, string? Address, string? Phone, bool IsDefault, bool IsActive, DateTime CreatedAt);

public sealed record SaveBranchRequest(string Code, string Name, BranchType Type, string? Address, string? Phone);

public sealed class BranchListRow
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public BranchType Type { get; set; }
    public string? Address { get; set; }
    public string? Phone { get; set; }
    public bool IsDefault { get; set; }
    public bool IsActive { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Readable by every signed-in user (forms need the lookup); edited with Settings.Update.</summary>
public static class BranchesGrid
{
    public const string Id = "branches";

    public static GridDefinition<BranchListRow> Definition { get; } = new()
    {
        Id = Id,
        AnyAuthenticatedUser = true,
        ExportPermission = Permissions.Settings.View,
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["code", "name"],
        Params = new Dictionary<string, GridParam> { ["type"] = new(GridParamType.Text), ["isActive"] = new(GridParamType.Boolean) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("code", "Code"),
            GridColumn.Text("name", "Name"),
            GridColumn.Enum("type", "Type"),
            GridColumn.Text("address", "Address") with { HiddenByDefault = true },
            GridColumn.Text("phone", "Phone") with { HiddenByDefault = true },
            GridColumn.Boolean("isDefault", "Default"),
            GridColumn.Boolean("isActive", "Active") with { AlwaysInclude = true },
            GridColumn.DateTime("createdAt", "Created") with { HiddenByDefault = true },
        ],
        Source = ctx => ctx.Db.Branches.Select(l => new BranchListRow
        {
            Id = l.Id,
            Code = l.Code,
            Name = l.Name,
            Type = l.Type,
            Address = l.Address,
            Phone = l.Phone,
            IsDefault = l.IsDefault,
            IsActive = l.IsActive,
            CreatedAt = l.CreatedAt,
        }),
    };
}

public sealed class SaveBranchRequestValidator : AbstractValidator<SaveBranchRequest>
{
    public SaveBranchRequestValidator()
    {
        RuleFor(x => x.Code).NotEmpty().MaximumLength(Branch.CodeMaxLength);
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Branch.NameMaxLength);
        RuleFor(x => x.Type).IsInEnum();
        RuleFor(x => x.Address).MaximumLength(Branch.AddressMaxLength);
        RuleFor(x => x.Phone).MaximumLength(Branch.PhoneMaxLength);
    }
}

/// <summary>The places the clinic works at. The default one cannot be switched off or deleted; one with clinical records cannot be deleted.</summary>
public sealed class BranchService(IAppDbContext db, ITenantContext tenant)
{
    public async Task<BranchDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        await db.Branches.AsNoTracking().Where(l => l.Id == id)
            .Select(l => new BranchDto(l.Id, l.Code, l.Name, l.Type, l.Address, l.Phone, l.IsDefault, l.IsActive, l.CreatedAt))
            .SingleOrDefaultAsync(cancellationToken) ?? throw NotFoundException.For("Branch", id);

    public async Task<LookupResult> LookupAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var query = db.Branches.AsNoTracking();
        var ids = request.ParseIds();
        if (ids.Count > 0)
        {
            var selected = await query.Where(l => ids.Contains(l.Id)).Select(l => new { l.Id, l.Name, l.Code, l.IsActive }).ToListAsync(cancellationToken);
            return new LookupResult(selected.Select(l => new LookupItem(Lookup.Id(l.Id), l.Name, l.Code, null, !l.IsActive)).ToList(), false);
        }

        if (!request.IncludeInactive)
        {
            query = query.Where(l => l.IsActive);
        }

        if (request.Term is { } term)
        {
            query = query.Where(l => l.Name.Contains(term) || l.Code.Contains(term));
        }

        var ordered = query.OrderByDescending(l => l.IsDefault).ThenBy(l => l.Name).ThenBy(l => l.Id).Select(l => new { l.Id, l.Name, l.Code, l.IsActive });
        return await Lookup.PageAsync(ordered, request, l => new LookupItem(Lookup.Id(l.Id), l.Name, l.Code, null, !l.IsActive), cancellationToken);
    }

    public async Task<BranchDto> CreateAsync(SaveBranchRequest request, CancellationToken cancellationToken = default)
    {
        await EnsureUniqueAsync(request, null, cancellationToken);
        PlanLimits.EnsureRoom(tenant, PlanLimits.Branches, await db.Branches.CountAsync(l => l.IsActive, cancellationToken));
        var branch = new Branch(request.Code, request.Name, request.Type);
        branch.Update(request.Code, request.Name, request.Type, request.Address, request.Phone);
        db.Branches.Add(branch);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(branch.Id, cancellationToken);
    }

    public async Task<BranchDto> UpdateAsync(int id, SaveBranchRequest request, CancellationToken cancellationToken = default)
    {
        var branch = await FindAsync(id, cancellationToken);
        await EnsureUniqueAsync(request, id, cancellationToken);
        branch.Update(request.Code, request.Name, request.Type, request.Address, request.Phone);
        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<BranchDto> SetActiveAsync(int id, bool active, CancellationToken cancellationToken = default)
    {
        var branch = await FindAsync(id, cancellationToken);
        if (active)
        {
            if (!branch.IsActive)
            {
                PlanLimits.EnsureRoom(tenant, PlanLimits.Branches, await db.Branches.CountAsync(l => l.IsActive, cancellationToken));
            }

            branch.Activate();
        }
        else
        {
            branch.Deactivate();
        }

        await db.SaveChangesAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    /// <summary>Makes this branch the default (activating it if needed); the previous default stays a normal branch.</summary>
    public async Task<BranchDto> SetDefaultAsync(int id, CancellationToken cancellationToken = default)
    {
        var branch = await FindAsync(id, cancellationToken);
        if (!branch.IsDefault)
        {
            // Two saves in one transaction: the filtered unique index allows one default at a time.
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            foreach (var current in await db.Branches.Where(l => l.IsDefault).ToListAsync(cancellationToken))
            {
                current.SetDefault(false);
            }

            await db.SaveChangesAsync(cancellationToken);
            branch.Activate();
            branch.SetDefault(true);
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        return await GetAsync(id, cancellationToken);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var branch = await FindAsync(id, cancellationToken);
        if (branch.IsDefault)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "The default branch cannot be deleted. Make another branch the default first.");
        }

        // Existence only, across every branch: a branch with records keeps them, whoever asks.
        if (await db.Appointments.IgnoreQueryFilters().AnyAsync(a => a.BranchId == id, cancellationToken)
            || await db.Encounters.IgnoreQueryFilters().AnyAsync(e => e.BranchId == id, cancellationToken)
            || await db.VitalSets.IgnoreQueryFilters().AnyAsync(v => v.BranchId == id, cancellationToken)
            || await db.Prescriptions.IgnoreQueryFilters().AnyAsync(p => p.BranchId == id, cancellationToken)
            || await db.LabOrders.IgnoreQueryFilters().AnyAsync(o => o.BranchId == id, cancellationToken)
            || await db.ClinicalDocuments.IgnoreQueryFilters().AnyAsync(d => d.BranchId == id, cancellationToken)
            || await db.FollowUps.IgnoreQueryFilters().AnyAsync(f => f.BranchId == id, cancellationToken)
            || await db.ClinicalLetters.IgnoreQueryFilters().AnyAsync(l => l.BranchId == id, cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.InUse, $"'{branch.Name}' has clinical records. Deactivate it instead.");
        }

        // Users who worked only here are left with no branch, and so with no records, until given one.
        db.UserBranches.RemoveRange(await db.UserBranches.Where(b => b.BranchId == id).ToListAsync(cancellationToken));
        db.Branches.Remove(branch);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task<Branch> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.Branches.SingleOrDefaultAsync(l => l.Id == id, cancellationToken) ?? throw NotFoundException.For("Branch", id);

    private async Task EnsureUniqueAsync(SaveBranchRequest request, int? exceptId, CancellationToken cancellationToken)
    {
        var code = request.Code.Trim();
        if (await db.Branches.AnyAsync(l => l.Code == code && l.Id != exceptId, cancellationToken))
        {
            throw ConflictException.Duplicate("code", $"A branch with the code '{code}' already exists.");
        }

        var name = request.Name.Trim();
        if (await db.Branches.AnyAsync(l => l.Name == name && l.Id != exceptId, cancellationToken))
        {
            throw ConflictException.Duplicate("name", $"A branch named '{name}' already exists.");
        }
    }
}
