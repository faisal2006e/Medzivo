/** Employees wire shapes (docs/11 §4). */

/** A row of the `employees` grid (default sort fullName asc; search: code, fullName, phone, email). */
export interface EmployeeListRow {
  id: number;
  code: string;
  fullName: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  branchId: number | null;
  branchName: string | null;
  /** `yyyy-MM-dd` — a calendar date, never time-zone shifted. */
  hireDate: string | null;
  isActive: boolean;
  userId: number | null;
  username: string | null;
  createdAt: string;
}

export interface EmployeeDto extends EmployeeListRow {
  address: string | null;
  updatedAt: string | null;
}

/** Create and update. `code` blank on create → the next EMP- number. */
export interface SaveEmployeeRequest {
  code: string;
  fullName: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  hireDate: string | null;
  branchId: number | null;
}
