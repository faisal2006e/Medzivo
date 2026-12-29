using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using FluentValidation;

namespace MediCore.Application.Features.Identity;

public sealed record UserDto(
    int Id,
    string Username,
    string FullName,
    string? Email,
    int RoleId,
    string RoleName,
    int? EmployeeId,
    string? EmployeeName,
    bool IsActive,
    bool MustChangePassword,
    DateTime? LastLoginAt,
    DateTime? LockoutEndAt,
    DateTime CreatedAt,
    DateTime? UpdatedAt,
    string RowVersion,
    bool IsSupport,
    bool AllBranches,
    IReadOnlyList<int> BranchIds,
    bool HasAuthenticator);

public sealed record CreateUserRequest(
    string Username,
    string FullName,
    string? Email,
    string Password,
    int RoleId,
    int? EmployeeId,
    bool AllBranches,
    IReadOnlyList<int>? BranchIds,
    bool MustChangePassword = true);

public sealed record UpdateUserRequest(string FullName, string? Email, int RoleId, int? EmployeeId, bool AllBranches, IReadOnlyList<int>? BranchIds, string RowVersion);

public sealed record ResetPasswordRequest(string NewPassword, bool MustChangePassword = true);

/// <summary>A row of the <c>users</c> grid. Settable properties: the grid engine projects into it.</summary>
public sealed class UserListRow
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Email { get; set; }
    public int RoleId { get; set; }
    public string RoleName { get; set; } = string.Empty;
    public int? EmployeeId { get; set; }
    public string? EmployeeName { get; set; }
    public bool IsActive { get; set; }
    public bool IsLockedOut { get; set; }
    public bool AllBranches { get; set; }
    public bool HasAuthenticator { get; set; }
    public DateTime? LastLoginAt { get; set; }
    public DateTime CreatedAt { get; set; }

    /// <summary>MediCore Support (docs/27), shown with its badge.</summary>
    public bool IsSupport { get; set; }
}

public static class UsersGrid
{
    public const string Id = "users";

    public static GridDefinition<UserListRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.User.View],
        DefaultSort = new GridSort("fullName", GridSort.Ascending),
        SearchColumns = ["username", "fullName", "email"],
        Params = new Dictionary<string, GridParam>
        {
            ["roleId"] = new(GridParamType.Number),
            ["isActive"] = new(GridParamType.Boolean),
        },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("username", "Username"),
            GridColumn.Text("fullName", "Full name"),
            GridColumn.Text("email", "Email"),
            GridColumn.Number("roleId", "Role id") with { HiddenByDefault = true },
            GridColumn.Text("roleName", "Role"),
            GridColumn.Number("employeeId", "Employee id") with { HiddenByDefault = true },
            GridColumn.Text("employeeName", "Employee"),
            GridColumn.Boolean("isActive", "Active") with { AlwaysInclude = true },
            GridColumn.Boolean("isLockedOut", "Locked out"),
            GridColumn.Boolean("allBranches", "Every branch"),
            GridColumn.Boolean("hasAuthenticator", "Authenticator"),
            GridColumn.DateTime("lastLoginAt", "Last sign-in"),
            GridColumn.DateTime("createdAt", "Created"),
            GridColumn.Boolean("isSupport", "Medzivo Support") with { HiddenByDefault = true, AlwaysInclude = true },
        ],
        Source = ctx => ctx.Db.Users.Select(u => new UserListRow
        {
            Id = u.Id,
            Username = u.Username,
            FullName = u.FullName,
            Email = u.Email,
            RoleId = u.RoleId,
            RoleName = u.Role.Name,
            EmployeeId = u.EmployeeId,
            EmployeeName = u.Employee != null ? u.Employee.FullName : null,
            IsActive = u.IsActive,
            IsLockedOut = u.LockoutEndAt != null && u.LockoutEndAt > ctx.UtcNow,
            AllBranches = u.AllBranches,
            HasAuthenticator = u.TotpSecret != null,
            LastLoginAt = u.LastLoginAt,
            CreatedAt = u.CreatedAt,
            IsSupport = u.IsSupport,
        }),
    };
}

public sealed class CreateUserRequestValidator : AbstractValidator<CreateUserRequest>
{
    public CreateUserRequestValidator()
    {
        RuleFor(x => x.Username).NotEmpty().Length(3, Domain.Identity.User.UsernameMaxLength)
            .Matches("^[A-Za-z0-9._-]+$").WithMessage("Username may contain letters, digits, '.', '_' and '-' only.");
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(Domain.Identity.User.FullNameMaxLength);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(Domain.Identity.User.EmailMaxLength).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
        RuleFor(x => x.BranchIds).Must(ids => ids is null || ids.Count <= 500);
        RuleFor(x => x.BranchIds).NotEmpty().When(x => !x.AllBranches).WithMessage("Choose at least one branch, or every branch.");
        RuleFor(x => x.RoleId).GreaterThan(0);
        RuleFor(x => x.EmployeeId).GreaterThan(0).When(x => x.EmployeeId is not null);
    }
}

public sealed class UpdateUserRequestValidator : AbstractValidator<UpdateUserRequest>
{
    public UpdateUserRequestValidator()
    {
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(Domain.Identity.User.FullNameMaxLength);
        RuleFor(x => x.Email).EmailAddress().MaximumLength(Domain.Identity.User.EmailMaxLength).When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.RoleId).GreaterThan(0);
        RuleFor(x => x.EmployeeId).GreaterThan(0).When(x => x.EmployeeId is not null);
        RuleFor(x => x.RowVersion).NotEmpty();
        RuleFor(x => x.BranchIds).Must(ids => ids is null || ids.Count <= 500);
        RuleFor(x => x.BranchIds).NotEmpty().When(x => !x.AllBranches).WithMessage("Choose at least one branch, or every branch.");
    }
}

public sealed class ResetPasswordRequestValidator : AbstractValidator<ResetPasswordRequest>
{
    public ResetPasswordRequestValidator() => RuleFor(x => x.NewPassword).NotEmpty().MaximumLength(128);
}
