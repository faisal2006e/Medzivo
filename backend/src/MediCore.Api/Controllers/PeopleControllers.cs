using MediCore.Api.Authorization;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Features.Identity;
using MediCore.Application.Features.People;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

[ApiController]
[Route("api/users")]
public sealed class UsersController(UserService users, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.User.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(UsersGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.User.View)]
    public Task<UserDto> Get(int id, CancellationToken cancellationToken) => users.GetAsync(id, cancellationToken);

    /// <summary>Names for filters: the audit screens and a doctor's own account.</summary>
    [HttpGet("lookup")]
    [HasPermission(P.User.View, P.AuditLog.View, P.Doctor.Manage)]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => users.LookupAsync(request, cancellationToken);

    [HttpPost]
    [HasPermission(P.User.Create)]
    public async Task<CreatedAtActionResult> Create(CreateUserRequest request, CancellationToken cancellationToken)
    {
        var user = await users.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = user.Id }, user);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.User.Update)]
    public Task<UserDto> Update(int id, UpdateUserRequest request, CancellationToken cancellationToken) => users.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [HasPermission(P.User.Update)]
    public Task<UserDto> Activate(int id, CancellationToken cancellationToken) => users.ActivateAsync(id, cancellationToken);

    [HttpPost("{id:int}/deactivate")]
    [HasPermission(P.User.Update)]
    public Task<UserDto> Deactivate(int id, CancellationToken cancellationToken) => users.DeactivateAsync(id, cancellationToken);

    [HttpPost("{id:int}/reset-password")]
    [HasPermission(P.User.Update)]
    public async Task<NoContentResult> ResetPassword(int id, ResetPasswordRequest request, CancellationToken cancellationToken)
    {
        await users.ResetPasswordAsync(id, request, cancellationToken);
        return NoContent();
    }

    /// <summary>For a lost phone.</summary>
    [HttpPost("{id:int}/reset-authenticator")]
    [HasPermission(P.User.Update)]
    public async Task<NoContentResult> ResetAuthenticator(int id, CancellationToken cancellationToken)
    {
        await users.ResetAuthenticatorAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpDelete("{id:int}")]
    [HasPermission(P.User.Delete)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await users.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}

[ApiController]
[Route("api/roles")]
public sealed class RolesController(RoleService roles, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Role.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(RolesGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Role.View)]
    public Task<RoleDto> Get(int id, CancellationToken cancellationToken) => roles.GetAsync(id, cancellationToken);

    [HttpGet("lookup")]
    [HasPermission(P.Role.View, P.User.View)]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => roles.LookupAsync(request, cancellationToken);

    [HttpPost]
    [HasPermission(P.Role.Manage)]
    public async Task<CreatedAtActionResult> Create(CreateRoleRequest request, CancellationToken cancellationToken)
    {
        var role = await roles.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = role.Id }, role);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Role.Manage)]
    public Task<RoleDto> Update(int id, UpdateRoleRequest request, CancellationToken cancellationToken) => roles.UpdateAsync(id, request, cancellationToken);

    [HttpPut("{id:int}/permissions")]
    [HasPermission(P.Role.Manage)]
    public Task<RoleDto> SetPermissions(int id, SetRolePermissionsRequest request, CancellationToken cancellationToken) =>
        roles.SetPermissionsAsync(id, request, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Role.Manage)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await roles.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}

[ApiController]
[Route("api/permissions")]
public sealed class PermissionsController : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Role.View)]
    public IReadOnlyList<PermissionGroupDto> Catalog() => RoleService.Catalog;
}

[ApiController]
[Route("api/employees")]
public sealed class EmployeesController(EmployeeService employees, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Employee.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(EmployeesGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Employee.View)]
    public Task<EmployeeDto> Get(int id, CancellationToken cancellationToken) => employees.GetAsync(id, cancellationToken);

    [HttpGet("lookup")]
    [HasPermission(P.Employee.View, P.User.Create, P.User.Update)]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => employees.LookupAsync(request, cancellationToken);

    [HttpPost]
    [HasPermission(P.Employee.Manage)]
    public async Task<CreatedAtActionResult> Create(SaveEmployeeRequest request, CancellationToken cancellationToken)
    {
        var employee = await employees.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = employee.Id }, employee);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Employee.Manage)]
    public Task<EmployeeDto> Update(int id, SaveEmployeeRequest request, CancellationToken cancellationToken) => employees.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [HasPermission(P.Employee.Manage)]
    public Task<EmployeeDto> Activate(int id, CancellationToken cancellationToken) => employees.ActivateAsync(id, cancellationToken);

    [HttpPost("{id:int}/deactivate")]
    [HasPermission(P.Employee.Manage)]
    public Task<EmployeeDto> Deactivate(int id, CancellationToken cancellationToken) => employees.DeactivateAsync(id, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Employee.Manage)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await employees.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}
