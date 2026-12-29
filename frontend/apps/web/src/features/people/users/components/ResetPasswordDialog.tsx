import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormCheckbox, FormInput, useServerErrors } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useResetUserPassword } from '../api';
import { passwordRuleText } from '@/components/form/validation';
import { resetPasswordSchema, toResetPasswordRequest, type ResetPasswordValues } from '../schemas';

/**
 * An administrator sets a new password for someone (User.Update). By default
 * they must change it at their next sign-in; either way every session they
 * have is signed out, because the reset rotates their security stamp.
 */
export function ResetPasswordDialog({
  userId,
  userName,
  typed = false,
  onClose,
}: {
  userId: number;
  userName: string;
  /** The page behind has unsaved typing: it reads the account again afterwards, and drops it. */
  typed?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const reset = useResetUserPassword();
  const [showPassword, setShowPassword] = useState(false);

  const policy = useAuth().user?.settings.password;
  const schema = useMemo(() => resetPasswordSchema(t, policy), [t, policy]);
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { newPassword: '', mustChangePassword: true },
  });
  // A policy failure may name the request field either way (docs/11 §0).
  const applyServerErrors = useServerErrors(form, { fieldMap: { password: 'newPassword' } });

  const submit = form.handleSubmit(async (values) => {
    try {
      await reset.mutateAsync({ id: userId, body: toResetPasswordRequest(values) });
      toast.success(t('users.toasts.passwordReset', { name: userName }));
      onClose();
    } catch (error) {
      report(error, applyServerErrors);
    }
  });

  return (
    <Dialog
      title={t('users.resetPassword.title')}
      description={t('users.resetPassword.description', { name: userName })}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={reset.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="reset-password-form" busy={reset.isPending}>
            {t('users.resetPassword.submit')}
          </Button>
        </>
      }
    >
      <form id="reset-password-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-2">
          <FormInput
            control={form.control}
            name="newPassword"
            label={t('users.resetPassword.newPassword')}
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            hint={passwordRuleText(t, policy)}
          />
          <ShowPasswordToggle checked={showPassword} onChange={setShowPassword} />
        </div>
        <FormCheckbox
          control={form.control}
          name="mustChangePassword"
          label={t('users.fields.mustChangePassword')}
          hint={t('users.fields.mustChangePasswordHint')}
        />
        {typed ? <p className="text-sm text-graphite-600">{t('people.typedLost')}</p> : null}
      </form>
    </Dialog>
  );
}
