import { lazy } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import AuthLayout from '@/layouts/AuthLayout';
import { BackOfficeLayout } from '@/layouts/shells';
import ForbiddenPage from '@/pages/Forbidden';
import LoginPage from '@/pages/Login';
import { MissingPage } from './MissingPage';
import { RequireAuth } from './RequireAuth';
import { HomeRedirect, RootLayout } from './RootLayout';
import { RouteErrorPage } from './RouteErrorPage';

const SupportEnterPage = lazy(() => import('@/pages/SupportEnter'));

/**
 * The route tree.
 *
 *   /login      the sign-in page
 *   /support    a Medzivo Support visit's link opens here
 *   (signed in)
 *     /         → the user's landing page
 *     anything  the app's shell, whose screens open as tabs
 *
 * The screens are not routes here: the screen a path opens, its tab title and its permission live in
 * `screens.tsx` + `ROUTES`, and the tab host renders each open tab from that table against the tab's
 * own location.
 */
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: '/login',
        element: <AuthLayout />,
        children: [{ index: true, element: <LoginPage /> }],
      },
      { path: '/support', element: <SupportEnterPage /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <HomeRedirect /> },
          {
            // The screens open as tabs; these children are what the shell shows for a path that is
            // not one of them: a 403 or a 404.
            element: <BackOfficeLayout />,
            children: [
              { path: '/403', element: <ForbiddenPage /> },
              { path: '*', element: <MissingPage /> },
            ],
          },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
