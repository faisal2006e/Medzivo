/** Users wire shapes (docs/11 §2). */

/** A row of the `users` grid (default sort fullName asc; search: username, fullName, email). */
export interface UserListRow {
  id: number;
  username: string;
  fullName: string;
  email: string | null;
  roleId: number;
  roleName: string;
  employeeId: number | null;
  employeeName: string | null;
  isActive: boolean;
  isLockedOut: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** Medzivo Support (docs/27): Medzivo's, not the clinic's — shown with its badge, never edited. */
  isSupport?: boolean;
}

export interface UserDto {
  id: number;
  username: string;
  fullName: string;
  email: string | null;
  roleId: number;
  roleName: string;
  employeeId: number | null;
  employeeName: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  lockoutEndAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  rowVersion: string;
  /** Works in every branch; otherwise only in these. */
  allBranches: boolean;
  branchIds: number[];
  hasAuthenticator: boolean;
  isSupport?: boolean;
}

export interface CreateUserRequest {
  username: string;
  fullName: string;
  email: string | null;
  password: string;
  roleId: number;
  employeeId: number | null;
  mustChangePassword: boolean;
  allBranches: boolean;
  branchIds: number[] | null;
}

/** Username is immutable; the rowVersion read with the record guards against lost updates. */
export interface UpdateUserRequest {
  fullName: string;
  email: string | null;
  roleId: number;
  employeeId: number | null;
  allBranches: boolean;
  branchIds: number[] | null;
  rowVersion: string;
}

export interface ResetPasswordRequest {
  newPassword: string;
  mustChangePassword: boolean;
}
