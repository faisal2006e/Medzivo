import type { TFunction } from 'i18next';
import { z } from 'zod';
import { blankToNull, createValidators } from '@/components/form/validation';
import type { CreateRoleRequest, RoleDto, UpdateRoleRequest } from './types';

export interface RoleFormValues {
  name: string;
  description: string;
  permissionCodes: string[];
}

/** Name required (≤100, unique server-side), description optional (≤500). */
export function roleFormSchema(t: TFunction) {
  const v = createValidators(t);
  return z.object({
    name: v.requiredText(100),
    description: v.optionalText(500),
    permissionCodes: z.array(z.string()),
  });
}

export const EMPTY_ROLE_FORM: RoleFormValues = { name: '', description: '', permissionCodes: [] };

export function roleToFormValues(role: RoleDto): RoleFormValues {
  return {
    name: role.name,
    description: role.description ?? '',
    permissionCodes: role.permissionCodes.toSorted(),
  };
}

export function toCreateRoleRequest(values: RoleFormValues): CreateRoleRequest {
  return {
    name: values.name.trim(),
    description: blankToNull(values.description),
    permissionCodes: [...new Set(values.permissionCodes)].toSorted(),
  };
}

export function toUpdateRoleRequest(values: RoleFormValues): UpdateRoleRequest {
  return { name: values.name.trim(), description: blankToNull(values.description) };
}

/** Same codes, in any order? */
export function sameCodes(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((code) => set.has(code));
}
