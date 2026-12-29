import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { toApiError } from '@/api/client';
import { FormInput, createValidators, passwordRuleText, useServerErrors } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import type { PasswordPolicyDto } from '@/types/auth';
import { usePlatformAuth } from '../PlatformAuth';

/** The portal's password rule (the server's PlatformAuthService.PasswordRules). */
export const PLATFORM_PASSWORD_POLICY: PasswordPolicyDto = {
  minLength: 12,
  requiresLetter: true,
  requiresDigit: true,
};

interface PasswordValues {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/**
 * Changing the portal password: at the first sign-in (a one-time password must go) and from
 * My account. Every other session of the person ends; this one continues on the new session.
 */
export function PasswordForm({
  submitLabel,
  onDone,
  wide = false,
}: {
  submitLabel: string;
  onDone?: () => void;
  /** As on the sign-in page: the button takes the whole width, and the first field the focus. */
  wide?: boolean;
}) {
  const { t } = useTranslation();
  const { changePassword } = usePlatformAuth();
  const [failure, setFailure] = useState<string | null>(null);
  const [show, setShow] = useState(false);

  const schema = useMemo(() => {
    const validators = createValidators(t);
    return z
      .object({
        currentPassword: z.string().min(1, t('validation.required')),
        newPassword: validators.password(PLATFORM_PASSWORD_POLICY),
        confirmPassword: z.string(),
      })
      .refine((values) => values.newPassword === values.confirmPassword, {
        path: ['confirmPassword'],
        message: t('platform.login.mismatch'),
      });
  }, [t]);

  const form = useForm<PasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const applyServerErrors = useServerErrors(form);

  // At sign-in the form is the whole page: the first field takes the focus.
  useEffect(() => {
    if (wide) form.setFocus('currentPassword');
  }, [wide, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await changePassword(values.currentPassword, values.newPassword);
      form.reset();
      onDone?.();
    } catch (caught) {
      const error = toApiError(caught);
      if (applyServerErrors(error)) return;
      setFailure(error.message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormInput
        control={form.control}
        name="currentPassword"
        label={t('platform.login.currentPassword')}
        type={show ? 'text' : 'password'}
        autoComplete="current-password"
        required
      />
      <FormInput
        control={form.control}
        name="newPassword"
        label={t('platform.login.newPassword')}
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        required
        hint={passwordRuleText(t, PLATFORM_PASSWORD_POLICY)}
      />
      <FormInput
        control={form.control}
        name="confirmPassword"
        label={t('platform.login.confirmPassword')}
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        required
      />
      <ShowPasswordToggle checked={show} onChange={setShow} />
      {failure ? <Notice tone="strike" live="alert" title={failure} /> : null}
      <div className="pt-1">
        <Button
          type="submit"
          variant="primary"
          busy={form.formState.isSubmitting}
          className={wide ? 'w-full' : ''}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
