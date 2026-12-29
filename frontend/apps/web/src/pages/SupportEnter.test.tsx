import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '@/components/ui/toast';
import {
  markSupportVisitEnded,
  resetSupportCode,
  supportVisitEnded,
} from '@/features/auth/supportVisit';
import { AuthProvider } from '@/hooks/useAuth';
import { RootLayout } from '@/routes/RootLayout';
import { makeSession } from '@/test/fixtures';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import SupportEnterPage from './SupportEnter';

const SLOW = { timeout: 10_000 };

const VISIT = {
  sessionId: 9,
  staffName: 'Olivia Owner',
  staffEmail: 'owner@medicore.test',
  reason: 'Receipts print twice on till 2',
  endsAt: '2026-09-16T23:30:00.000Z',
};

/** `/support` under the real session provider, opened at `address` (its fragment included). */
function openSupport(address: string) {
  window.history.replaceState(null, '', address);
  server.use(
    mswHttp.post(apiPath('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')),
  );
  const router = createMemoryRouter(
    [
      {
        element: <RootLayout />,
        children: [
          { path: '/support', element: <SupportEnterPage /> },
          { path: '/dashboard', element: <p>The dashboard</p> },
          { path: '/login', element: <p>The sign-in page</p> },
        ],
      },
    ],
    { initialEntries: ['/support'] },
  );
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ToastProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}

afterEach(() => {
  resetSupportCode();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Opening a Medzivo Support link', () => {
  it('opens the clinic as Medzivo Support once, and takes the code off the address', async () => {
    const codes: unknown[] = [];
    server.use(
      mswHttp.post(apiPath('/auth/support'), async ({ request }) => {
        codes.push(await request.json());
        return ok(
          makeSession(
            {},
            {
              username: 'medicore-support',
              fullName: 'Medzivo Support',
              role: { id: 1, name: 'Super Admin', isSuperAdmin: true },
              permissions: [P.Dashboard.View],
              isSupport: true,
              support: VISIT,
            },
          ),
        );
      }),
    );
    const router = openSupport('/support#code=abc123');

    expect(await screen.findByText('The dashboard', {}, SLOW)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/dashboard');
    expect(codes).toEqual([{ code: 'abc123' }]);
    // The code never stays where a screenshot, a bookmark or the history could keep it.
    expect(window.location.hash).toBe('');
  });

  it('says plainly when the link has been used or is out of date', async () => {
    server.use(
      mswHttp.post(apiPath('/auth/support'), () =>
        fail(401, 'SUPPORT_LINK_INVALID', 'This support link has been used or is out of date.'),
      ),
    );
    openSupport('/support#code=spent');

    expect(
      await screen.findByText('This link has been used or is out of date', {}, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the sign-in page' })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('says the visit has ended when support was signed out, once', async () => {
    markSupportVisitEnded();
    openSupport('/support');

    expect(await screen.findByText('The support visit has ended', {}, SLOW)).toBeInTheDocument();
    await waitFor(() => expect(supportVisitEnded()).toBe(false));
  });

  it('says a link without its code is not complete', async () => {
    openSupport('/support');

    expect(await screen.findByText('This link is not complete', {}, SLOW)).toBeInTheDocument();
  });
});
