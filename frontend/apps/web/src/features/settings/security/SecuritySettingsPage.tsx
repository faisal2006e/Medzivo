import { useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import type { TFunction } from 'i18next';
import { Controller, type Control, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useHost } from '@/app/host';
import { Checkbox } from '@/components/ui/Checkbox';
import { FormSection } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { SettingRow, SettingRows } from '../components/SettingRow';
import { SettingsGroupsForm, type SavedGroups } from '../components/SettingsGroupsForm';

const GROUPS = ['security'] as const;
type Groups = (typeof GROUPS)[number];

interface SecurityFormValues {
  security: {
    maxFailedLoginAttempts: string;
    lockoutMinutes: string;
    passwordMinLength: string;
    passwordRequiresDigit: boolean;
    passwordRequiresLetter: boolean;
    requireMfaForPrivileged: boolean;
  };
}

/** The server's own limits (SecuritySettingsValidator). */
export const SECURITY_LIMITS = {
  attempts: [0, 100],
  lockoutMinutes: [1, 1440],
  passwordLength: [6, 128],
} as const;

/** A whole number from `min` to `max`, typed as text. */
function wholeBetween(t: TFunction, [min, max]: readonly [number, number]) {
  return z
    .string()
    .trim()
    .refine(
      (value) => /^\d{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max,
      t('validation.wholeBetween', { min, max }),
    );
}

function schema(t: TFunction) {
  return z.object({
    security: z.object({
      maxFailedLoginAttempts: wholeBetween(t, SECURITY_LIMITS.attempts),
      lockoutMinutes: wholeBetween(t, SECURITY_LIMITS.lockoutMinutes),
      passwordMinLength: wholeBetween(t, SECURITY_LIMITS.passwordLength),
      passwordRequiresDigit: z.boolean(),
      passwordRequiresLetter: z.boolean(),
      requireMfaForPrivileged: z.boolean(),
    }),
  });
}

const toValues = ({ security }: SavedGroups<Groups>): SecurityFormValues => ({
  security: {
    maxFailedLoginAttempts: String(security.maxFailedLoginAttempts),
    lockoutMinutes: String(security.lockoutMinutes),
    passwordMinLength: String(security.passwordMinLength),
    passwordRequiresDigit: security.passwordRequiresDigit,
    passwordRequiresLetter: security.passwordRequiresLetter,
    requireMfaForPrivileged: security.requireMfaForPrivileged,
  },
});

const toGroups = ({ security }: SecurityFormValues): SavedGroups<Groups> => ({
  security: {
    maxFailedLoginAttempts: Number(security.maxFailedLoginAttempts),
    lockoutMinutes: Number(security.lockoutMinutes),
    passwordMinLength: Number(security.passwordMinLength),
    passwordRequiresDigit: security.passwordRequiresDigit,
    passwordRequiresLetter: security.passwordRequiresLetter,
    requireMfaForPrivileged: security.requireMfaForPrivileged,
  },
});

/**
 * `/settings/security` (Settings.View; changes with Settings.Update) — the sign-in policy
 * (docs/16 §5): how many wrong passwords lock an account and for how long, and what a new
 * password must contain. Existing passwords are checked against it when they next change.
 */
export default function SecuritySettingsPage() {
  const { t } = useTranslation();
  // Off on this server: the clinic's own choice is not shown, and saving the page keeps it as it was.
  const { authenticator } = useHost();
  const resolver = useMemo(() => zodResolver(schema(t)), [t]);
  return (
    <SettingsGroupsForm
      groups={GROUPS}
      title={t('settings.security.title')}
      toValues={toValues}
      toGroups={toGroups}
      resolver={resolver}
      savedMessage={t('settings.security.saved')}
    >
      {({ control }) => (
        <>
          <FormSection
            title={t('settings.security.sections.passwords')}
            hint={t('settings.security.sections.passwordsHint')}
            cols={1}
          >
            <SettingRows>
              <NumberRow
                control={control}
                name="security.passwordMinLength"
                label={t('settings.security.fields.passwordMinLength')}
                unit={t('settings.security.units.characters')}
              />
              <CheckRow
                control={control}
                name="security.passwordRequiresLetter"
                label={t('settings.security.fields.requiresLetter')}
              />
              <CheckRow
                control={control}
                name="security.passwordRequiresDigit"
                label={t('settings.security.fields.requiresDigit')}
              />
            </SettingRows>
          </FormSection>
          <FormSection
            title={t('settings.security.sections.lockout')}
            hint={t('settings.security.sections.lockoutHint')}
            cols={1}
          >
            <SettingRows>
              <NumberRow
                control={control}
                name="security.maxFailedLoginAttempts"
                label={t('settings.security.fields.attempts')}
                hint={t('settings.security.fields.attemptsHint')}
                unit={t('settings.security.units.tries')}
              />
              <NumberRow
                control={control}
                name="security.lockoutMinutes"
                label={t('settings.security.fields.lockoutMinutes')}
                hint={t('settings.security.fields.lockoutMinutesHint')}
                unit={t('settings.security.units.minutes')}
              />
            </SettingRows>
          </FormSection>
          {authenticator ? (
            <FormSection
              title={t('settings.security.sections.mfa')}
              hint={t('settings.security.sections.mfaHint')}
              cols={1}
            >
              <SettingRows>
                <CheckRow
                  control={control}
                  name="security.requireMfaForPrivileged"
                  label={t('settings.security.fields.requireMfa')}
                  hint={t('settings.security.fields.requireMfaHint')}
                />
              </SettingRows>
            </FormSection>
          ) : null}
        </>
      )}
    </SettingsGroupsForm>
  );
}

interface RowProps {
  control: Control<SecurityFormValues>;
  name: FieldPath<SecurityFormValues>;
  label: string;
  hint?: string;
}

function NumberRow({ control, name, label, hint, unit }: RowProps & { unit: string }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <SettingRow label={label} hint={hint} unit={unit} error={fieldState.error?.message}>
          {/* Taken as it is typed, so Save wakes up before the field is left. */}
          <Input
            ref={field.ref}
            name={field.name}
            value={String(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
            inputMode="numeric"
            autoComplete="off"
            aria-required
            className="text-end tabular-nums"
          />
        </SettingRow>
      )}
    />
  );
}

function CheckRow({ control, name, label, hint }: RowProps) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <SettingRow label={label} hint={hint} error={fieldState.error?.message}>
          <Checkbox
            ref={field.ref}
            name={field.name}
            checked={Boolean(field.value)}
            onChange={field.onChange}
            onBlur={field.onBlur}
            label=""
          />
        </SettingRow>
      )}
    />
  );
}
