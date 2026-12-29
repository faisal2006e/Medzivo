import type { TFunction } from 'i18next';
import { z } from 'zod';
import { blankToNull, createValidators, idOrNull } from '@/components/form/validation';
import type { EmployeeDto, SaveEmployeeRequest } from './types';

/**
 * The employee form, with the server's lengths (code 20, name 100, designation
 * 100, phone 30, email 256, address 500). A blank code is numbered by the
 * server (`EMP-0007`); branch and hire date are optional.
 */
export interface EmployeeFormValues {
  code: string;
  fullName: string;
  designation: string;
  phone: string;
  email: string;
  address: string;
  hireDate: string;
  branchId: string;
}

export function employeeFormSchema(t: TFunction) {
  const v = createValidators(t);
  return z.object({
    code: v.optionalText(20),
    fullName: v.requiredText(100),
    designation: v.optionalText(100),
    phone: v.optionalText(30),
    email: v.optionalEmail(256),
    address: v.optionalText(500),
    hireDate: v.optionalDate(),
    branchId: z.string(),
  });
}

export const EMPTY_EMPLOYEE_FORM: EmployeeFormValues = {
  code: '',
  fullName: '',
  designation: '',
  phone: '',
  email: '',
  address: '',
  hireDate: '',
  branchId: '',
};

export function employeeToFormValues(employee: EmployeeDto): EmployeeFormValues {
  return {
    code: employee.code,
    fullName: employee.fullName,
    designation: employee.designation ?? '',
    phone: employee.phone ?? '',
    email: employee.email ?? '',
    address: employee.address ?? '',
    hireDate: employee.hireDate ?? '',
    branchId: employee.branchId === null ? '' : String(employee.branchId),
  };
}

export function toSaveEmployeeRequest(values: EmployeeFormValues): SaveEmployeeRequest {
  return {
    code: values.code.trim(),
    fullName: values.fullName.trim(),
    designation: blankToNull(values.designation),
    phone: blankToNull(values.phone),
    email: blankToNull(values.email),
    address: blankToNull(values.address),
    hireDate: values.hireDate || null,
    branchId: idOrNull(values.branchId),
  };
}
