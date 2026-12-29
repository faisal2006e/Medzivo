import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useSearchParams } from 'react-router';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { resolvePostLoginRedirect } from '@/features/auth/redirect';
import { usePublicRegional } from '@/features/auth/usePublicRegional';
import { useAuth } from '@/hooks/useAuth';
import { ClinicBrand } from './backoffice/ClinicBrand';
import { SignedOutPage } from './SignedOutPage';

/**
 * The signed-out shell: one form with the clinic's own name over it,
 * in the clinic's language and formats (`GET /public/regional`).
 *
 * Also the one place that sends a signed-in user onward (docs/05 §1): after a
 * successful sign-in, or on opening `/login` while already signed in, to the
 * requested page if they may open it, else to their landing page.
 */
export default function AuthLayout() {
  const { t } = useTranslation();
  const { status, user } = useAuth();
  const [params] = useSearchParams();
  const business = usePublicRegional();

  if (status === 'authenticated' && user) {
    return <Navigate to={resolvePostLoginRedirect(user, params.get('returnUrl'))} replace />;
  }

  return (
    <SignedOutPage
      // The clinic's own name comes first; Medzivo's logo stands in until it is known.
      brand={business ? <ClinicBrand name={business} size="md" /> : <MedzivoLogo size={34} />}
      note={t('auth.secureNote')}
    >
      <Outlet />
    </SignedOutPage>
  );
}
