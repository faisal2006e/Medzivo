import { useTranslation } from 'react-i18next';
import { useHost } from '@/app/host';
import { StatusDot } from '@/components/ui/Badge';
import { DetailItem } from '@/components/ui/DetailItem';
import { FormSection } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/toast';
import { useFormat } from '@/utils/format';
import { PasswordForm } from '../components/PasswordForm';
import { usePlatformAuth } from '../PlatformAuth';

/** The signed-in person's own sign-in: who they are, and a new password. */
export default function AccountPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const { user } = usePlatformAuth();
  const { authenticator } = useHost();
  if (!user) return null;

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title={t('platform.account.title')} />
      <div>
        <FormSection title={t('platform.account.signIn')} cols={1}>
          <dl className="grid gap-x-5 gap-y-4 @lg:grid-cols-2">
            <DetailItem label={t('platform.users.fullName')}>{user.fullName}</DetailItem>
            <DetailItem label={t('platform.users.email')}>{user.email}</DetailItem>
            {authenticator ? (
              <DetailItem label={t('platform.users.authenticator')}>
                {user.hasAuthenticator ? (
                  t('platform.users.authSet')
                ) : (
                  <StatusDot tone="flag">{t('platform.users.authNotSet')}</StatusDot>
                )}
              </DetailItem>
            ) : null}
            <DetailItem label={t('platform.users.lastLogin')}>
              {user.lastLoginAt ? format.dateTime(user.lastLoginAt) : t('platform.users.never')}
            </DetailItem>
          </dl>
        </FormSection>
        <FormSection
          title={t('platform.account.changePassword')}
          hint={t('platform.account.changeHint')}
          cols={1}
        >
          <div className="max-w-sm">
            <PasswordForm
              submitLabel={t('platform.account.changePassword')}
              onDone={() => toast.success(t('platform.account.changed'))}
            />
          </div>
        </FormSection>
      </div>
    </div>
  );
}
