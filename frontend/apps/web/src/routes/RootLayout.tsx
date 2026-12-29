import { Suspense } from 'react';
import { Navigate, Outlet } from 'react-router';
import { resolvePostLoginRedirect } from '@/features/auth/redirect';
import { useAuth } from '@/hooks/useAuth';
import { FullPageSpinner } from '@/layouts/FullPageStatus';

/**
 * The top of the route tree: nothing renders until the session is known (the
 * bootstrap refresh has answered), so no guard ever decides on a half-started
 * session; and a lazily loaded shell shows a spinner while its chunk arrives.
 */
export function RootLayout() {
  const { status } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Outlet />
    </Suspense>
  );
}

/** `/` — straight to the user's landing page (docs/05 §1). */
export function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? resolvePostLoginRedirect(user, null) : '/login'} replace />;
}
