import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { z } from 'zod';
import { FormInput, useServerErrors } from '@/components/form';
import { createValidators, passwordRuleText } from '@/components/form/validation';
import { Button } from '@/components/ui/Button';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { MeDto, PasswordPolicyDto } from '@/types/auth';

export interface ChangePasswordValues {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export function changePasswordSchema(t: TFunction, policy?: PasswordPolicyDto) {
  const v = createValidators(t);
  return z
    .object({
      currentPassword: z.string().min(1, t('validation.required')),
      newPassword: v.password(policy),
      confirmPassword: z.string().min(1, t('validation.required')),
    })
    .refine((values) => values.newPassword === values.confirmPassword, {
      path: ['confirmPassword'],
      message: t('validation.passwordMismatch'),
    })
    .refine((values) => values.newPassword !== values.currentPassword, {
      path: ['newPassword'],
      message: t('validation.passwordUnchanged'),
    });
}

const EMPTY: ChangePasswordValues = { currentPassword: '', newPassword: '', confirmPassword: '' };

/**
 * `POST /api/auth/change-password`. The response is a new session (the
 * security stamp rotated, so every OTHER session was signed out); it is
 * applied at once, and `onChanged` gets the refreshed user.
 */
export function ChangePasswordForm({
  secondary = false,
  onChanged,
}: {
  /** While something else on the page has to be done first. */
  secondary?: boolean;
  onChanged?: (user: MeDto) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const { changePassword, user } = useAuth();
  const [showPasswords, setShowPasswords] = useState(false);

  const policy = user?.settings.password;
  const schema = useMemo(() => changePasswordSchema(t, policy), [t, policy]);
  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  });
  const applyServerErrors = useServerErrors(form, { fieldMap: { password: 'newPassword' } });

  const submit = form.handleSubmit(async (values) => {
    try {
      const changed = await changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      toast.success(t('profile.changePassword.success'));
      form.reset(EMPTY);
      onChanged?.(changed);
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  const type = showPasswords ? 'text' : 'password';

  return (
    <form onSubmit={submit} noValidate className="max-w-sm space-y-4">
      <FormInput
        control={form.control}
        name="currentPassword"
        label={t('profile.changePassword.current')}
        type={type}
        autoComplete="current-password"
        required
      />
      <FormInput
        control={form.control}
        name="newPassword"
        label={t('profile.changePassword.new')}
        type={type}
        autoComplete="new-password"
        required
        hint={passwordRuleText(t, policy)}
      />
      <FormInput
        control={form.control}
        name="confirmPassword"
        label={t('profile.changePassword.confirm')}
        type={type}
        autoComplete="new-password"
        required
      />
      <ShowPasswordToggle checked={showPasswords} onChange={setShowPasswords} />
      <div>
        <Button
          type="submit"
          variant={secondary ? 'secondary' : 'primary'}
          busy={form.formState.isSubmitting}
        >
          {t('profile.changePassword.submit')}
        </Button>
      </div>
    </form>
  );
}
