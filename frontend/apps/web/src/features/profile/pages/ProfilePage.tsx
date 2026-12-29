import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useHost } from '@/app/host';
import { DetailItem } from '@/components/ui/DetailItem';
import { FormSection } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { resolvePostLoginRedirect } from '@/features/auth/redirect';
import { useAuth } from '@/hooks/useAuth';
import { AuthenticatorCard } from '../components/AuthenticatorCard';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { SignatureSection } from '../components/SignatureSection';

/**
 * `/profile`: any signed-in user, with their details, a doctor's signature, the change-password
 * form and, where this server uses one, the authenticator, one under the other.
 *
 * With `?mustChange=1` (or while the account is flagged) it is the only page
 * the route guard allows: a notice says why, and a successful change sends the
 * user on to their landing page.
 */
export default function ProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const host = useHost();
  const [params] = useSearchParams();
  const mustChange = Boolean(user?.mustChangePassword) || params.get('mustChange') === '1';

  if (!user) return null;

  // Either is first on the page while it is what stands between the user and their work. Asked for one,
  // the user can always set it up: the page may have been open since before the server used any.
  const hasPlace = host.authenticator || user.mustSetUpMfa;
  const authenticator =
    user.isSupport || mustChange || !hasPlace ? null : (
      <AuthenticatorCard
        onDone={(updated) => {
          if (user.mustSetUpMfa)
            navigate(resolvePostLoginRedirect(updated, null), { replace: true });
        }}
      />
    );

  const password = user.isSupport ? null : (
    <FormSection
      title={t('profile.changePassword.title')}
      hint={t('profile.changePassword.hint')}
      cols={1}
    >
      <ChangePasswordForm
        secondary={user.mustSetUpMfa && !mustChange}
        onChanged={(updated) => {
          if (mustChange) navigate(resolvePostLoginRedirect(updated, null), { replace: true });
        }}
      />
    </FormSection>
  );

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title={t('profile.title')} />

      {mustChange ? (
        <Notice tone="flag" live="alert" title={t('profile.mustChangeTitle')}>
          {t('profile.mustChangeBody')}
        </Notice>
      ) : null}

      {!mustChange && user.mustSetUpMfa ? (
        <Notice tone="flag" live="alert" title={t('profile.mfa.mustTitle')}>
          {t('profile.mfa.mustBody')}
        </Notice>
      ) : null}

      <div>
        {user.mustSetUpMfa ? authenticator : null}
        {mustChange ? password : null}

        <FormSection
          title={t('profile.details')}
          hint={user.isSupport ? undefined : t('profile.detailsHint')}
          cols={1}
        >
          <dl className="grid gap-x-5 gap-y-4 @lg:grid-cols-2">
            <DetailItem label={t('profile.fields.fullName')}>{user.fullName}</DetailItem>
            <DetailItem label={t('profile.fields.username')}>{user.username}</DetailItem>
            <DetailItem label={t('profile.fields.email')}>
              {user.email ?? <span className="text-graphite-500">{t('common.notSet')}</span>}
            </DetailItem>
            <DetailItem label={t('profile.fields.role')}>{user.role.name}</DetailItem>
          </dl>
        </FormSection>

        {/* Only the password matters until it is changed: every other request is refused. */}
        {mustChange || user.mustSetUpMfa ? null : <SignatureSection />}

        {user.isSupport ? (
          // Medzivo Support has no password to change (docs/27).
          <FormSection title={t('profile.support.title')} cols={1}>
            <p className="text-base text-graphite-700">{t('profile.support.body')}</p>
          </FormSection>
        ) : null}

        {mustChange ? null : password}
        {user.mustSetUpMfa ? null : authenticator}
      </div>
    </div>
  );
}
