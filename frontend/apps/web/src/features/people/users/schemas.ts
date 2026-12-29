import type { TFunction } from 'i18next';
import { z } from 'zod';
import { blankToNull, createValidators, idOrNull } from '@/components/form/validation';
import type { PasswordPolicyDto } from '@/types/auth';
import type { CreateUserRequest, ResetPasswordRequest, UpdateUserRequest, UserDto } from './types';

/**
 * The user form, mirroring the server's rules (docs/11 §2) for UX: username
 * 3–50 of `[A-Za-z0-9._-]`, full name required (≤100), email optional and
 * valid (≤256), a password on create (≥8 with a letter and a digit), a role.
 */
export const USERNAME_PATTERN = /^[A-Za-z0-9._-]+$/;

export interface UserFormValues {
  username: string;
  fullName: string;
  email: string;
  password: string;
  roleId: string;
  employeeId: string;
  mustChangePassword: boolean;
  allBranches: boolean;
  branchIds: string[];
}

export function userFormSchema(t: TFunction, mode: 'create' | 'edit', policy?: PasswordPolicyDto) {
  const v = createValidators(t);
  return z
    .object({
      username:
        mode === 'create'
          ? z
              .string()
              .trim()
              .min(3, t('users.validation.usernameLength'))
              .max(50, t('users.validation.usernameLength'))
              .regex(USERNAME_PATTERN, t('users.validation.usernameCharacters'))
          : z.string(),
      fullName: v.requiredText(100),
      email: v.optionalEmail(256),
      password: mode === 'create' ? v.password(policy) : z.string(),
      roleId: v.requiredSelect(),
      employeeId: z.string(),
      mustChangePassword: z.boolean(),
      allBranches: z.boolean(),
      branchIds: z.array(z.string()),
    })
    .refine((values) => values.allBranches || values.branchIds.length > 0, {
      path: ['branchIds'],
      message: t('users.validation.branches'),
    });
}

export const EMPTY_USER_FORM: UserFormValues = {
  username: '',
  fullName: '',
  email: '',
  password: '',
  roleId: '',
  employeeId: '',
  // New accounts change the password an administrator chose for them.
  mustChangePassword: true,
  allBranches: false,
  branchIds: [],
};

export function userToFormValues(user: UserDto): UserFormValues {
  return {
    username: user.username,
    fullName: user.fullName,
    email: user.email ?? '',
    password: '',
    roleId: String(user.roleId),
    employeeId: user.employeeId === null ? '' : String(user.employeeId),
    mustChangePassword: user.mustChangePassword,
    allBranches: user.allBranches,
    // Sorted, as the form hands them on: one taken out and put back leaves nothing to save.
    branchIds: user.branchIds.map(String).toSorted(),
  };
}

const branches = (values: UserFormValues) => ({
  allBranches: values.allBranches,
  branchIds: values.allBranches ? null : values.branchIds.map(Number),
});

export function toCreateUserRequest(values: UserFormValues): CreateUserRequest {
  return {
    username: values.username.trim(),
    fullName: values.fullName.trim(),
    email: blankToNull(values.email),
    password: values.password,
    roleId: Number(values.roleId),
    employeeId: idOrNull(values.employeeId),
    mustChangePassword: values.mustChangePassword,
    ...branches(values),
  };
}

export function toUpdateUserRequest(values: UserFormValues, rowVersion: string): UpdateUserRequest {
  return {
    fullName: values.fullName.trim(),
    email: blankToNull(values.email),
    roleId: Number(values.roleId),
    employeeId: idOrNull(values.employeeId),
    ...branches(values),
    rowVersion,
  };
}

export interface ResetPasswordValues {
  newPassword: string;
  mustChangePassword: boolean;
}

export function resetPasswordSchema(t: TFunction, policy?: PasswordPolicyDto) {
  const v = createValidators(t);
  return z.object({ newPassword: v.password(policy), mustChangePassword: z.boolean() });
}

export function toResetPasswordRequest(values: ResetPasswordValues): ResetPasswordRequest {
  return { newPassword: values.newPassword, mustChangePassword: values.mustChangePassword };
}
