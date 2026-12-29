using MediCore.Domain.Common;

namespace MediCore.Domain.Clinics;

public enum BranchType : byte
{
    Clinic = 1,
    Laboratory = 2,
}

/// <summary>One place a clinic sees patients. Clinical records carry the branch they were made at.</summary>
[Audited(Module = "Branches")]
public class Branch : AuditableEntity<int>, ISoftDelete
{
    public const int CodeMaxLength = 20;
    public const int NameMaxLength = 100;
    public const int AddressMaxLength = 500;
    public const int PhoneMaxLength = 30;

    private Branch()
    {
    }

    public Branch(string code, string name, BranchType type, bool isDefault = false)
    {
        Code = code.Trim();
        Name = name.Trim();
        Type = type;
        IsDefault = isDefault;
        IsActive = true;
    }

    public string Code { get; private set; } = null!;
    public string Name { get; private set; } = null!;
    public BranchType Type { get; private set; }
    public string? Address { get; private set; }
    public string? Phone { get; private set; }
    public bool IsDefault { get; private set; }
    public bool IsActive { get; private set; }

    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string code, string name, BranchType type, string? address, string? phone)
    {
        Code = code.Trim();
        Name = name.Trim();
        Type = type;
        Address = Text.Clean(address);
        Phone = Text.Clean(phone);
    }

    public void SetDefault(bool isDefault) => IsDefault = isDefault;

    public void Activate() => IsActive = true;

    public void Deactivate()
    {
        if (IsDefault)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "The default branch cannot be deactivated.");
        }

        IsActive = false;
    }
}

/// <summary>A branch a user may work at. Users without <c>AllBranches</c> see clinical records of these only.</summary>
[Audited(Module = "Users")]
public class UserBranch : Entity<int>
{
    private UserBranch()
    {
    }

    public UserBranch(int userId, int branchId)
    {
        UserId = userId;
        BranchId = branchId;
    }

    public int UserId { get; private set; }
    public int BranchId { get; private set; }
}
