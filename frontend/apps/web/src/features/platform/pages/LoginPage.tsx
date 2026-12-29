import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams } from 'react-router';
import { toApiError, type ApiError } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { ShowPasswordToggle } from '@/components/ui/ShowPasswordToggle';
import {
  describeLoginFailure,
  retryAfterSeconds,
  type LoginFailure,
} from '@/features/auth/loginFailure';
import { SignedOutPage } from '@/layouts/SignedOutPage';
import { ErrorCode } from '@/types/envelope';
import { platformAuth } from '../api';
import { PasswordForm } from '../components/PasswordForm';
import { QrCode } from '@/components/ui/QrCode';
import { usePlatformAuth } from '../PlatformAuth';
import { PortalBrand } from '../PlatformLayout';
import type { PlatformLoginStep } from '../types';

/**
 * Signing in to the admin portal (docs/20 §8): the password, then a code from an authenticator
 * app (set up with a QR code the first time) if this server uses one, then, while the password is
 * one somebody else set, a password of the person's own. Only then the portal.
 */

/** Where to go after signing in: a path on this site, never the sign-in page itself. */
export function safeReturnUrl(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  return raw.startsWith('/login') ? '/' : raw;
}

/** `JBSWY3DPEHPK3PXP` → `JBSW Y3DP EHPK 3PXP`: easier to type into a phone. */
export function groupKey(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

const CODE = /^\d{6}$/;

export default function LoginPage() {
  const { t } = useTranslation();
  const { status, user } = usePlatformAuth();
  const [params] = useSearchParams();

  if (status === 'authenticated' && user) {
    if (!user.mustChangePassword)
      return <Navigate to={safeReturnUrl(params.get('returnUrl'))} replace />;
    return (
      <PortalDoor>
        <h1 className="text-lg font-semibold text-ink">{t('platform.login.changeTitle')}</h1>
        <p className="mt-1.5 mb-5 text-sm text-graphite-600">{t('platform.login.changeBody')}</p>
        <PasswordForm submitLabel={t('platform.login.saveAndContinue')} wide />
      </PortalDoor>
    );
  }

  return (
    <PortalDoor>
      <SignInSteps />
    </PortalDoor>
  );
}

/** The frame every signed-out page has, with the portal's name on it: nobody should take it for a clinic's. */
function PortalDoor({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <SignedOutPage brand={<PortalBrand onDark={false} />} note={t('auth.secureNote')}>
      {children}
    </SignedOutPage>
  );
}

type Step = { step: 'password' } | Exclude<PlatformLoginStep, { step: 'signedIn' }>;

function SignInSteps() {
  const { t } = useTranslation();
  const { applySession } = usePlatformAuth();
  const [step, setStep] = useState<Step>({ step: 'password' });
  const [failure, setFailure] = useState<LoginFailure | null>(null);

  const startAgain = () => {
    setFailure(null);
    setStep({ step: 'password' });
  };

  /** A step token lives five minutes; after that the password comes first again. */
  const onStepFailure = (error: ApiError) => {
    if (error.code === ErrorCode.SessionExpired) {
      setStep({ step: 'password' });
    }
    setFailure(describeLoginFailure(error, t));
  };

  if (step.step === 'setup') {
    return (
      <CodeStep
        title={t('platform.login.setupTitle')}
        body={t('platform.login.setupBody')}
        failure={failure}
        onStartAgain={startAgain}
        onSubmit={async (code) => {
          setFailure(null);
          try {
            applySession(await platformAuth.setup(step.setupToken, code));
          } catch (caught) {
            onStepFailure(toApiError(caught));
            throw caught;
          }
        }}
      >
        <div className="mb-5 space-y-4">
          <QrCode text={step.otpauthUri} label={t('platform.login.qrLabel')} />
          <div>
            <p className="text-sm text-graphite-600">{t('platform.login.setupKey')}</p>
            <div className="mt-1 flex items-start justify-between gap-3">
              <code className="min-w-0 py-1 font-mono text-sm break-words text-ink select-all">
                {groupKey(step.secret)}
              </code>
              <CopyButton value={step.secret} name={t('platform.login.setupKeyName')} />
            </div>
          </div>
        </div>
      </CodeStep>
    );
  }

  if (step.step === 'code') {
    return (
      <CodeStep
        title={t('platform.login.codeTitle')}
        body={t('platform.login.codeBody')}
        failure={failure}
        onStartAgain={startAgain}
        onSubmit={async (code) => {
          setFailure(null);
          try {
            applySession(await platformAuth.code(step.challengeToken, code));
          } catch (caught) {
            onStepFailure(toApiError(caught));
            throw caught;
          }
        }}
      />
    );
  }

  return (
    <PasswordStep
      failure={failure}
      onFailure={setFailure}
      onNext={(next) => {
        setFailure(null);
        if (next.step === 'signedIn') applySession(next.session);
        else setStep(next);
      }}
    />
  );
}

function PasswordStep({
  failure,
  onFailure,
  onNext,
}: {
  failure: LoginFailure | null;
  onFailure: (failure: LoginFailure | null) => void;
  onNext: (step: PlatformLoginStep) => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // The page exists to be typed into: the email takes the focus.
  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = window.setTimeout(() => setWaitSeconds((seconds) => seconds - 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [waitSeconds]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!email.trim() || !password) return;
    setBusy(true);
    onFailure(null);
    try {
      onNext(await platformAuth.login(email.trim(), password));
    } catch (caught) {
      const error = toApiError(caught);
      onFailure(describeLoginFailure(error, t));
      const seconds = error.code === ErrorCode.RateLimited ? retryAfterSeconds(error) : null;
      if (seconds) setWaitSeconds(seconds);
      setPassword('');
      // Emptied for the next try, not left out: it needs no message of its own.
      setTouched(false);
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const missing = t('validation.required');
  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <h1 className="mb-5 text-lg font-semibold text-ink">{t('platform.login.title')}</h1>
      <div className="space-y-4">
        <Field
          label={t('platform.login.email')}
          errors={touched && !email.trim() ? [missing] : undefined}
        >
          <Input
            ref={emailRef}
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <Field
          label={t('platform.login.password')}
          errors={touched && !password ? [missing] : undefined}
        >
          <Input
            ref={passwordRef}
            type={show ? 'text' : 'password'}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
          />
        </Field>
        <ShowPasswordToggle checked={show} onChange={setShow} />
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
        busy={busy}
        disabled={waitSeconds > 0}
        className="mt-6 w-full"
      >
        {waitSeconds > 0
          ? t('auth.waitSeconds', { count: waitSeconds })
          : t('platform.login.signIn')}
      </Button>
    </form>
  );
}

function CodeStep({
  title,
  body,
  failure,
  onSubmit,
  onStartAgain,
  children,
}: {
  title: string;
  body: string;
  failure: LoginFailure | null;
  /** Rejects when the code was refused, so the field is cleared for the next one. */
  onSubmit: (code: string) => Promise<void>;
  onStartAgain: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    codeRef.current?.focus();
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = code.replace(/\s+/g, '');
    if (!CODE.test(digits)) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(digits);
    } catch {
      setCode('');
      codeRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <h1 className="text-lg font-semibold text-ink">{title}</h1>
      <p className="mt-1.5 mb-5 text-sm text-graphite-600">{body}</p>
      {children}
      <Field
        label={t('platform.login.codeLabel')}
        errors={invalid ? [t('platform.login.codeInvalid')] : undefined}
      >
        <Input
          ref={codeRef}
          value={code}
          onChange={(value) => {
            setCode(value);
            setInvalid(false);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
        />
      </Field>
      {failure ? (
        <div className="mt-5">
          <Notice tone="strike" live="alert" title={failure.message} />
        </div>
      ) : null}
      <Button type="submit" variant="primary" busy={busy} className="mt-6 w-full">
        {t('platform.login.verify')}
      </Button>
      <Button variant="ghost" onClick={onStartAgain} className="mt-2 w-full">
        {t('platform.login.startAgain')}
      </Button>
    </form>
  );
}
