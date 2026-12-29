using MediCore.Domain.Common;
using MediCore.Domain.Clinics;

namespace MediCore.Domain.People;

[Audited(Module = "Employees")]
public class Employee : AuditableEntity<int>, ISoftDelete
{
    public const int CodeMaxLength = 20;
    public const int FullNameMaxLength = 100;
    public const int DesignationMaxLength = 100;
    public const int PhoneMaxLength = 30;
    public const int EmailMaxLength = 256;
    public const int AddressMaxLength = 500;

    private Employee()
    {
    }

    public Employee(string code, string fullName)
    {
        Code = code.Trim();
        FullName = fullName.Trim();
        IsActive = true;
    }

    public string Code { get; private set; } = null!;
    public string FullName { get; private set; } = null!;
    public string? Designation { get; private set; }
    public string? Phone { get; private set; }
    public string? Email { get; private set; }
    public string? Address { get; private set; }
    public DateOnly? HireDate { get; private set; }
    public int? BranchId { get; private set; }
    public Branch? Branch { get; private set; }
    public bool IsActive { get; private set; }

    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string code, string fullName, string? designation, string? phone, string? email, string? address, DateOnly? hireDate, int? branchId)
    {
        Code = code.Trim();
        FullName = fullName.Trim();
        Designation = Clean(designation);
        Phone = Clean(phone);
        Email = Clean(email);
        Address = Clean(address);
        HireDate = hireDate;
        BranchId = branchId;
    }

    public void Activate() => IsActive = true;

    public void Deactivate() => IsActive = false;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
