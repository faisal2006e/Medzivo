import { lazy, useEffect, useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, Navigate, useLocation, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from '@/app/queryClient';
import { ToastProvider } from '@/components/ui/toast';
import { FullPageSpinner } from '@/layouts/FullPageStatus';
import { RouteErrorPage } from '@/routes/RouteErrorPage';
import { addPlatformStrings } from './i18n';
import { PlatformAuthProvider, usePlatformAuth } from './PlatformAuth';
import PlatformLayout from './PlatformLayout';
import LoginPage from './pages/LoginPage';

// The portal's words come with the portal, before anything of it renders.
addPlatformStrings();

const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ClinicsPage = lazy(() => import('./pages/ClinicsPage'));
const NewClinicPage = lazy(() => import('./pages/NewClinicPage'));
const ClinicDetailPage = lazy(() => import('./pages/ClinicDetailPage'));
const SignUpsPage = lazy(() => import('./pages/SignUpsPage'));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'));
const PlansPage = lazy(() => import('./pages/PlansPage'));
const UsersPage = lazy(() => import('./pages/UsersPage'));
const ActivityPage = lazy(() => import('./pages/ActivityPage'));
const BackupsPage = lazy(() => import('./pages/BackupsPage'));
const StoragePage = lazy(() => import('./pages/StoragePage'));
const EmailPage = lazy(() => import('./pages/EmailPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const PlatformNotFound = lazy(() => import('./pages/PlatformNotFound'));

/** Nothing renders until the session is known; then the signed-out go to sign in. */
export function SessionGate({ children }: { children: ReactNode }) {
  const { status } = usePlatformAuth();
  if (status === 'loading') return <FullPageSpinner />;
  return children;
}

function RequirePlatformUser() {
  const { status, user } = usePlatformAuth();
  const location = useLocation();
  if (status !== 'authenticated' || !user) {
    const back = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={back === '/' ? '/login' : `/login?returnUrl=${encodeURIComponent(back)}`}
        replace
      />
    );
  }
  // A one-time password opens nothing but the form that replaces it.
  if (user.mustChangePassword) return <Navigate to="/login" replace />;
  return <PlatformLayout />;
}

/**
 * The admin portal's routes (docs/20 §8), on `admin.medicore.local`:
 *
 *   /login                 the password, the authenticator, a password of one's own
 *   /                      the dashboard
 *   /clinics, /clinics/new, /clinics/:clinicId
 *   /plans, /users, /activity, /backups, /storage, /payments, /sign-ups, /email, /settings, /account
 */
export const platformRoutes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        element: <RequirePlatformUser />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'clinics', element: <ClinicsPage /> },
          { path: 'clinics/new', element: <NewClinicPage /> },
          { path: 'clinics/:clinicId', element: <ClinicDetailPage /> },
          { path: 'sign-ups', element: <SignUpsPage /> },
          { path: 'payments', element: <PaymentsPage /> },
          { path: 'plans', element: <PlansPage /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'activity', element: <ActivityPage /> },
          { path: 'backups', element: <BackupsPage /> },
          { path: 'storage', element: <StoragePage /> },
          { path: 'email', element: <EmailPage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'account', element: <AccountPage /> },
          { path: '*', element: <PlatformNotFound /> },
        ],
      },
    ],
  },
];

// One router for the page's life (it owns the history listener).
let router: ReturnType<typeof createBrowserRouter> | null = null;

/** The admin portal: its own server state, toasts and session, apart from any clinic's. */
export default function PlatformApp() {
  const { t } = useTranslation();
  const [queryClient] = useState(createQueryClient);
  router ??= createBrowserRouter(platformRoutes);

  useEffect(() => {
    document.title = t('platform.brand');
  }, [t]);

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <PlatformAuthProvider>
          <SessionGate>
            <RouterProvider router={router} />
          </SessionGate>
        </PlatformAuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
