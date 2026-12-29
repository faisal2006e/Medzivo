import type { TFunction } from 'i18next';
import { z } from 'zod';
import type { PasswordPolicyDto } from '@/types/auth';
import { toBig } from '@/utils/money';
import { DEFAULT_PASSWORD_POLICY, PASSWORD_MAX_LENGTH } from './passwordRule';

export {
  DEFAULT_PASSWORD_POLICY,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRuleText,
} from './passwordRule';

/**
 * Zod building blocks with translated messages, shared by every form schema.
 *
 * Client validation mirrors the server's FluentValidation rules for UX only —
 * the API validates every request regardless (docs/01 §4 "Validation").
 */

export function createValidators(t: TFunction) {
  const required = t('validation.required');
  const maxLength = (count: number) => t('validation.maxLength', { count });

  return {
    /** Required text, trimmed, at most `max` characters. */
    requiredText: (max: number) => z.string().trim().min(1, required).max(max, maxLength(max)),

    /** Optional text, trimmed ('' when blank), at most `max` characters. */
    optionalText: (max: number) => z.string().trim().max(max, maxLength(max)),

    /** Optional email: '' or a valid address. */
    optionalEmail: (max = 256) =>
      z
        .string()
        .trim()
        .max(max, maxLength(max))
        .refine(
          (value) => value === '' || z.email().safeParse(value).success,
          t('validation.email'),
        ),

    /** A dropdown that must hold a value (ids travel as strings until submit). */
    requiredSelect: () => z.string().min(1, t('validation.selectRequired')),

    /**
     * A new password under the business's policy — the Security settings, as the
     * signed-in user's settings carry them — or the default policy when none is
     * known. The server checks it again.
     */
    password: (policy: PasswordPolicyDto = DEFAULT_PASSWORD_POLICY) => {
      let rule = z
        .string()
        .min(policy.minLength, t('validation.passwordMinLength', { count: policy.minLength }))
        .max(PASSWORD_MAX_LENGTH, maxLength(PASSWORD_MAX_LENGTH));
      if (policy.requiresLetter) rule = rule.regex(/\p{L}/u, t('validation.passwordLetter'));
      if (policy.requiresDigit) rule = rule.regex(/\d/, t('validation.passwordDigit'));
      return rule;
    },

    /** An optional ISO date (`yyyy-MM-dd`) or ''. */
    optionalDate: () =>
      z
        .string()
        .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), t('validation.date')),

    /**
     * A decimal STRING (money or quantity) — '' allowed unless `required`.
     * `min: 'zero'` rejects negatives, `min: 'positive'` rejects zero too, and
     * `whole` rejects a fraction (a unit without decimals, BR-16).
     */
    decimal: (options: DecimalRule = {}) =>
      z.string().superRefine((value, ctx) => {
        const message = decimalProblem(value, options);
        if (message) ctx.addIssue({ code: 'custom', message: t(message) });
      }),
  };
}

export interface DecimalRule {
  required?: boolean;
  min?: 'zero' | 'positive';
  whole?: boolean;
}

/** Which rule a decimal string breaks, as the key of its message — or null when it is fine. */
export function decimalProblem(
  value: string,
  { required = false, min, whole = false }: DecimalRule,
):
  | 'validation.required'
  | 'validation.number'
  | 'validation.notNegative'
  | 'validation.greaterThanZero'
  | 'validation.wholeNumber'
  | null {
  if (value.trim() === '') return required ? 'validation.required' : null;
  const big = toBig(value);
  if (!big) return 'validation.number';
  if (min === 'zero' && big.lt(0)) return 'validation.notNegative';
  if (min === 'positive' && big.lte(0)) return 'validation.greaterThanZero';
  if (whole && !big.mod(1).eq(0)) return 'validation.wholeNumber';
  return null;
}

export type Validators = ReturnType<typeof createValidators>;

/** The messages alone, for a schema that builds its own rules. */
export function zodMessages(t: TFunction) {
  return {
    required: t('validation.required'),
    selectRequired: t('validation.selectRequired'),
    email: t('validation.email'),
    maxLength: (count: number) => t('validation.maxLength', { count }),
  };
}

export type ZodMessages = ReturnType<typeof zodMessages>;

/** '' → null, for optional strings the API wants as null. */
export function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** A dropdown's string id → the API's number (or null when empty). */
export function idOrNull(value: string): number | null {
  if (!value) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
