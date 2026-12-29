using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Domain.People;
using FluentValidation;

namespace MediCore.Application.Features.People;

public sealed record EmployeeDto(
    int Id,
    string Code,
    string FullName,
    string? Designation,
    string? Phone,
    string? Email,
    string? Address,
    DateOnly? HireDate,
    int? BranchId,
    string? BranchName,
    bool IsActive,
    int? UserId,
    string? Username,
    DateTime CreatedAt,
    DateTime? UpdatedAt);

/// <summary>Create and update body. A blank code on create means "take the next EMP- number".</summary>
public sealed record SaveEmployeeRequest(
    string? Code,
    string FullName,
    string? Designation,
    string? Phone,
    string? Email,
    string? Address,
    DateOnly? HireDate,
    int? BranchId);

public sealed class EmployeeListRow
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Designation { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public int? BranchId { get; set; }
    public string? BranchName { get; set; }
    public DateOnly? HireDate { get; set; }
    public bool IsActive { get; set; }
    public int? UserId { get; set; }
    public string? Username { get; set; }
    public DateTime CreatedAt { get; set; }
}

public static class EmployeesGrid
{
    public const string Id = "employees";

    public static GridDefinition<EmployeeListRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Employee.View],
        DefaultSort = new GridSort("fullName", GridSort.Ascending),
        SearchColumns = ["code", "fullName", "phone", "email"],
        Params = new Dictionary<string, GridParam>
        {
            ["branchId"] = new(GridParamType.Number),
            ["isActive"] = new(GridParamType.Boolean),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("code", "Code"),
            GridColumn.Text("fullName", "Name"),
            GridColumn.Text("designation", "Designation"),
            GridColumn.Text("phone", "Phone"),
            GridColumn.Text("email", "Email"),
            GridColumn.Number("branchId", "Branch id") with { HiddenByDefault = true },
            GridColumn.Text("branchName", "Branch"),
            GridColumn.Date("hireDate", "Hired"),
            GridColumn.Boolean("isActive", "Active") with { AlwaysInclude = true },
            GridColumn.Number("userId", "User id") with { HiddenByDefault = true },
            GridColumn.Text("username", "User"),
            GridColumn.DateTime("createdAt", "Created"),
        ],
        Source = ctx => ctx.Db.Employees.Select(e => new EmployeeListRow
        {
            Id = e.Id,
            Code = e.Code,
            FullName = e.FullName,
            Designation = e.Designation,
            Phone = e.Phone,
            Email = e.Email,
            BranchId = e.BranchId,
            BranchName = e.Branch != null ? e.Branch.Name : null,
            HireDate = e.HireDate,
            IsActive = e.IsActive,
            UserId = ctx.Db.Users.Where(u => u.EmployeeId == e.Id).Select(u => (int?)u.Id).FirstOrDefault(),
            Username = ctx.Db.Users.Where(u => u.EmployeeId == e.Id).Select(u => u.Username).FirstOrDefault(),
            CreatedAt = e.CreatedAt,
        }),
    };
}

public sealed class SaveEmployeeRequestValidator : AbstractValidator<SaveEmployeeRequest>
{
    public SaveEmployeeRequestValidator()
    {
        RuleFor(x => x.Code).MaximumLength(Employee.CodeMaxLength);
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(Employee.FullNameMaxLength);
        RuleFor(x => x.Designation).MaximumLength(Employee.DesignationMaxLength);
        RuleFor(x => x.Phone).MaximumLength(Employee.PhoneMaxLength);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(Employee.EmailMaxLength).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.Address).MaximumLength(Employee.AddressMaxLength);
        RuleFor(x => x.BranchId).GreaterThan(0).When(x => x.BranchId is not null);
    }
}
