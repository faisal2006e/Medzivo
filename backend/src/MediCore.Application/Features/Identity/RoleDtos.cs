using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using FluentValidation;

namespace MediCore.Application.Features.Identity;

public sealed record RoleDto(
    int Id,
    string Name,
    string? Description,
    bool IsSystem,
    bool IsSuperAdmin,
    int UserCount,
    IReadOnlyList<string> PermissionCodes,
    DateTime CreatedAt,
    DateTime? UpdatedAt);

public sealed record CreateRoleRequest(string Name, string? Description, IReadOnlyList<string>? PermissionCodes);

public sealed record UpdateRoleRequest(string Name, string? Description);

public sealed record SetRolePermissionsRequest(IReadOnlyList<string> PermissionCodes);

public sealed record PermissionItemDto(string Code, string Description);

public sealed record PermissionGroupDto(string Module, IReadOnlyList<PermissionItemDto> Permissions);

public sealed class RoleListRow
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public bool IsSystem { get; set; }
    public int UserCount { get; set; }
    public int PermissionCount { get; set; }
    public DateTime CreatedAt { get; set; }
}

public static class RolesGrid
{
    public const string Id = "roles";

    public static GridDefinition<RoleListRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Role.View],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["name", "description"],
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("name", "Role"),
            GridColumn.Text("description", "Description"),
            GridColumn.Boolean("isSystem", "System") with { AlwaysInclude = true },
            GridColumn.Number("userCount", "Users"),
            GridColumn.Number("permissionCount", "Permissions"),
            GridColumn.DateTime("createdAt", "Created"),
        ],
        Source = ctx => ctx.Db.Roles.Select(r => new RoleListRow
        {
            Id = r.Id,
            Name = r.Name,
            Description = r.Description,
            IsSystem = r.IsSystem,
            UserCount = ctx.Db.Users.Count(u => u.RoleId == r.Id),
            PermissionCount = r.IsSystem ? Permissions.All.Count : r.Permissions.Count,
            CreatedAt = r.CreatedAt,
        }),
    };
}

public sealed class CreateRoleRequestValidator : AbstractValidator<CreateRoleRequest>
{
    public CreateRoleRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Domain.Identity.Role.NameMaxLength);
        RuleFor(x => x.Description).MaximumLength(Domain.Identity.Role.DescriptionMaxLength);
        RuleForEach(x => x.PermissionCodes).Must(Permissions.IsDefined).WithMessage("'{PropertyValue}' is not a known permission.");
    }
}

public sealed class UpdateRoleRequestValidator : AbstractValidator<UpdateRoleRequest>
{
    public UpdateRoleRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Domain.Identity.Role.NameMaxLength);
        RuleFor(x => x.Description).MaximumLength(Domain.Identity.Role.DescriptionMaxLength);
    }
}

public sealed class SetRolePermissionsRequestValidator : AbstractValidator<SetRolePermissionsRequest>
{
    public SetRolePermissionsRequestValidator()
    {
        RuleFor(x => x.PermissionCodes).NotNull();
        RuleForEach(x => x.PermissionCodes).Must(Permissions.IsDefined).WithMessage("'{PropertyValue}' is not a known permission.");
    }
}
