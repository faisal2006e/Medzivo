import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, FormSection } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { QrCode } from '@/components/ui/QrCode';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import type { MeDto, MfaSetupDto } from '@/types/auth';

/**
 * Two-step sign-in, a section of the profile: whether it is on, and what to do about it. Setting
 * it up is one short task in a dialog: scan a code, prove it works, and from then on a password
 * alone does not open the records.
 */
export function AuthenticatorCard({ onDone }: { onDone: (user: MeDto) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const { user, refreshMe } = useAuth();
  const [setup, setSetup] = useState<MfaSetupDto | null>(null);
  const [code, setCode] = useState('');
  const [removing, setRemoving] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  const offer = () =>
    run(async () => {
      setSetup(await apiPost<MfaSetupDto>(API.AUTH.MFA_SETUP));
      setCode('');
    });
  const enable = () =>
    run(async () => {
      await apiPost(API.AUTH.MFA_ENABLE, { code });
      const updated = await refreshMe();
      setSetup(null);
      toast.success(t('profile.mfa.on'));
      onDone(updated);
    });
  const remove = () =>
    run(async () => {
      await apiPost(API.AUTH.MFA_REMOVE, { password });
      await refreshMe();
      setRemoving(false);
      setPassword('');
      toast.success(t('profile.mfa.off'));
    });

  return (
    <FormSection title={t('profile.mfa.title')} hint={t('profile.mfa.hint')} cols={1}>
      <p className="text-base text-ink">
        {t(user.hasAuthenticator ? 'profile.mfa.isOn' : 'profile.mfa.isOff')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={user.mustSetUpMfa ? 'primary' : 'secondary'}
          busy={busy && !removing && !setup}
          onClick={() => void offer()}
        >
          {t(user.hasAuthenticator ? 'profile.mfa.replace' : 'profile.mfa.setUp')}
        </Button>
        {user.hasAuthenticator ? (
          <Button onClick={() => setRemoving(true)}>{t('profile.mfa.remove')}</Button>
        ) : null}
      </div>
      {setup ? (
        <Dialog
          title={t('profile.mfa.scan')}
          description={t('profile.mfa.steps')}
          onClose={() => setSetup(null)}
          dismissOnBackdrop={false}
          footer={
            <>
              <Button onClick={() => setSetup(null)}>{t('common.cancel')}</Button>
              <Button
                type="submit"
                form="authenticator-form"
                variant="primary"
                busy={busy}
                disabled={!/^\d{6}$/.test(code)}
              >
                {t('profile.mfa.confirm')}
              </Button>
            </>
          }
        >
          <form
            id="authenticator-form"
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (/^\d{6}$/.test(code)) void enable();
            }}
          >
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:gap-6">
              <QrCode text={setup.otpAuthUri} label={t('profile.mfa.scan')} />
              <div className="min-w-0 text-sm text-graphite-600">
                <p>{t('profile.mfa.byHand')}</p>
                <p className="mt-1 font-mono break-all text-ink">{setup.secret}</p>
              </div>
            </div>
            <Field label={t('auth.code')} required>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={setCode}
                className="max-w-44"
              />
            </Field>
          </form>
        </Dialog>
      ) : null}
      {removing ? (
        <Dialog
          title={t('profile.mfa.removeTitle')}
          description={t('profile.mfa.removeBody')}
          onClose={() => setRemoving(false)}
          footer={
            <>
              <Button onClick={() => setRemoving(false)}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                busy={busy}
                disabled={!password}
                onClick={() => void remove()}
              >
                {t('profile.mfa.remove')}
              </Button>
            </>
          }
        >
          <Field label={t('auth.password')} required>
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
          </Field>
        </Dialog>
      ) : null}
    </FormSection>
  );
}
