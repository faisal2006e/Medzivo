import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { toApiError } from '@/api/client';
import { FormInput, useServerErrors } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import {
  describeLoginFailure,
  retryAfterSeconds,
  type LoginFailure,
} from '@/features/auth/loginFailure';
import { useAuth } from '@/hooks/useAuth';
import { ErrorCode } from '@/types/envelope';

/**
 * Sign in.
 *
 * Shows the server's own message for each failure it describes, with the
 * detail its `meta` carries. Where to go afterwards is the layout's job
 * (docs/05 §1: the requested URL if permitted, else the user's landing page),
 * so this page only signs in.
 */

interface LoginValues {
  username: string;
  password: string;
  code: string;
}

export default function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  /** The password was right; the server now wants the authenticator's six digits. */
  const [askCode, setAskCode] = useState(false);

  const schema = useMemo(
    () =>
      z.object({
        username: z.string().trim().min(1, t('auth.usernameRequired')),
        password: z.string().min(1, t('auth.passwordRequired')),
        code: askCode ? z.string().trim().regex(/^\d{6}$/, t('auth.codeRequired')) : z.string(),
      }),
    [t, askCode],
  );
  const form = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { username: '', password: '', code: '' },
  });
  const applyServerErrors = useServerErrors(form);

  // The page exists to be typed into: the username takes the focus when it opens.
  useEffect(() => {
    form.setFocus('username');
  }, [form]);

  useEffect(() => {
    if (askCode) form.setFocus('code');
  }, [askCode, form]);

  // A rate-limited form stays disabled until the server's wait is over.
  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = window.setTimeout(() => setWaitSeconds((seconds) => seconds - 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [waitSeconds]);
  const waiting = waitSeconds > 0;

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await login(values.username.trim(), values.password, askCode ? values.code.trim() : undefined);
    } catch (caught) {
      const error = toApiError(caught);
      if (error.code === ErrorCode.Validation && applyServerErrors(error)) return;
      if (error.code === ErrorCode.MfaRequired) {
        setAskCode(true);
        return;
      }
      if (error.code === ErrorCode.InvalidCode) {
        setAskCode(true);
        setFailure(describeLoginFailure(error, t));
        form.setValue('code', '');
        form.setFocus('code');
        return;
      }
      setFailure(describeLoginFailure(error, t));
      const seconds = error.code === ErrorCode.RateLimited ? retryAfterSeconds(error) : null;
      if (seconds) setWaitSeconds(seconds);
      setAskCode(false);
      form.setValue('code', '');
      form.setValue('password', '');
      form.setFocus('password');
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="mb-5 text-lg font-semibold text-ink">{t('auth.signIn')}</h1>

      <div className="space-y-4">
        <FormInput
          control={form.control}
          name="username"
          label={t('auth.username')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
        <FormInput
          control={form.control}
          name="password"
          label={t('auth.password')}
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
        />
        {askCode ? (
          <FormInput
            control={form.control}
            name="code"
            label={t('auth.code')}
            hint={t('auth.codeHint')}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
          />
        ) : (
          <ShowPasswordToggle checked={showPassword} onChange={setShowPassword} />
        )}
      </div>

      {failure ? (
        <div className="mt-5">
          <Notice tone="strike" live="alert" title={failure.message}>
            {failure.detail ?? null}
          </Notice>
        </div>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        busy={form.formState.isSubmitting}
        disabled={waiting}
        className="mt-6 w-full"
      >
        {waiting ? t('auth.waitSeconds', { count: waitSeconds }) : t('auth.signIn')}
      </Button>
      <p className="mt-4 text-xs text-graphite-600">{t('auth.forgotten')}</p>
    </form>
  );
}
