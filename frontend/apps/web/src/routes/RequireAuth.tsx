import { Navigate, Outlet, useLocation } from 'react-router';
import { MUST_CHANGE_PASSWORD_URL, MUST_SET_UP_MFA_URL } from '@/features/auth/redirect';
import { supportVisitEnded } from '@/features/auth/supportVisit';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from './access';

/**
 * The gate to every signed-in route.
 *
 *  - Signed out: to `/login?returnUrl=<where they were going>`, so signing in
 *    brings them back.
 *  - Signed out at the end of a Medzivo Support visit: to `/support`, which
 *    says the visit is over instead of offering the clinic's sign-in (docs/27).
 *  - A password that must be changed: to the change-password form, from
 *    anywhere, until it is done (docs/05 §1).
 *  - An authenticator the clinic asks of this account and it has none: to the same page, likewise.
 */
export function RequireAuth() {
  const { status, user } = useAuth();
  const location = useLocation();

  if (status !== 'authenticated' || !user) {
    if (supportVisitEnded()) return <Navigate to="/support" replace />;
    const target = `${location.pathname}${location.search}${location.hash}`;
    const returnUrl = target && target !== '/' ? `?returnUrl=${encodeURIComponent(target)}` : '';
    return <Navigate to={`/login${returnUrl}`} replace />;
  }

  if (user.mustChangePassword && location.pathname !== ROUTES.profile.path) {
    return <Navigate to={MUST_CHANGE_PASSWORD_URL} replace />;
  }

  if (user.mustSetUpMfa && location.pathname !== ROUTES.profile.path) {
    return <Navigate to={MUST_SET_UP_MFA_URL} replace />;
  }

  return <Outlet />;
}
