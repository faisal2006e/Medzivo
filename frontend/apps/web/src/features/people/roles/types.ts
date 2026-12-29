/** Roles & permissions wire shapes (docs/11 §3). */

/** A row of the `roles` grid (default sort name asc; search: name, description). */
export interface RoleListRow {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
  createdAt: string;
}

export interface RoleDto {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  isSuperAdmin: boolean;
  userCount: number;
  permissionCodes: string[];
  createdAt: string;
  updatedAt: string | null;
}

export interface PermissionDto {
  code: string;
  description: string;
}

export interface PermissionGroupDto {
  module: string;
  permissions: PermissionDto[];
}

export interface CreateRoleRequest {
  name: string;
  description: string | null;
  permissionCodes: string[];
}

export interface UpdateRoleRequest {
  name: string;
  description: string | null;
}

export interface UpdateRolePermissionsRequest {
  permissionCodes: string[];
}
