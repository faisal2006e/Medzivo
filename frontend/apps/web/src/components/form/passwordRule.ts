import type { TFunction } from 'i18next';
import type { PasswordPolicyDto } from '@/types/auth';

/*
 * What a password must have, apart from the form schemas: a patient's pages say it too, and do not
 * load the library the schemas are written in.
 */

/** Password policy defaults (Security settings: 8 characters, a letter and a digit). */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const DEFAULT_PASSWORD_POLICY: PasswordPolicyDto = {
  minLength: PASSWORD_MIN_LENGTH,
  requiresLetter: true,
  requiresDigit: true,
};

/** The password policy in words, for a password field's hint. */
export function passwordRuleText(
  t: TFunction,
  policy: PasswordPolicyDto = DEFAULT_PASSWORD_POLICY,
): string {
  const kind =
    policy.requiresLetter && policy.requiresDigit
      ? 'both'
      : policy.requiresLetter
        ? 'letter'
        : policy.requiresDigit
          ? 'digit'
          : 'plain';
  return t(`validation.passwordRules.${kind}`, { count: policy.minLength });
}
