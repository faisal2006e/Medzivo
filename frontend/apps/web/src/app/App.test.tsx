import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { setAccessToken } from '@/api/client';
import { GridProviders } from '@/components/grid/GridProviders';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from '@/hooks/useAuth';
import { routes } from '@/routes/router';
import { makeSession } from '@/test/fixtures';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import type { MeDto, SessionDto } from '@/types/auth';
import { P } from '@/types/permissions';

/**
 * The whole app — real router, session provider, API client and ported grid —
 * against MSW. These are the Phase 1 exit flows the unit tests cannot see end
 * to end: where each kind of user lands, the forced password change, and the
 * users grid talking to its endpoints.
 */

const SLOW = { timeout: 10_000 };

function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ToastProvider>
        <AuthProvider>
          <GridProviders>
            <RouterProvider router={router} />
          </GridProviders>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** No refresh cookie: the app starts signed out. */
function signedOut() {
  server.use(
    mswHttp.post(apiPath('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')),
  );
}

/** A refresh cookie for this user: the app starts signed in. */
function signedIn(user: Partial<MeDto>) {
  server.use(mswHttp.post(apiPath('/auth/refresh'), () => ok(makeSession({}, user))));
}

async function signInAs(user: Partial<MeDto>, session: Partial<SessionDto> = {}) {
  server.use(mswHttp.post(apiPath('/auth/login'), () => ok(makeSession(session, user))));
  const actor = userEvent.setup();
  await actor.type(await screen.findByLabelText('Username', {}, SLOW), 'someone');
  await actor.type(screen.getByLabelText('Password'), 'Secret123');
  await actor.click(screen.getByRole('button', { name: 'Sign in' }));
}

afterEach(() => {
  setAccessToken(null);
});

describe('app routing', () => {
  it('sends a signed-out visitor to sign in, then back to the page they asked for', async () => {
    signedOut();
    const router = renderApp('/people/roles');

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?returnUrl=%2Fpeople%2Froles');

    server.use(
      mswHttp.get(apiPath('/grid-column-access/me/roles'), () =>
        ok({
          gridId: 'roles',
          columns: [],
          defaultSort: { column: 'name', direction: 'asc' },
          maxPageSize: 200,
          maxExportRows: 50000,
          exportable: false,
          lastModified: null,
        }),
      ),
      mswHttp.get(apiPath('/roles'), () =>
        ok({ data: [], totalRecords: 0, recordsFiltered: 0, currentPage: 1, pageSize: 50 }),
      ),
    );
    await signInAs({ permissions: [P.Role.View, P.Dashboard.View] });

    await waitFor(() => expect(router.state.location.pathname).toBe('/people/roles'), SLOW);
    expect(
      await screen.findByRole('heading', { name: 'Roles', level: 1 }, SLOW),
    ).toBeInTheDocument();
  });

  it('holds a privileged user on the profile page until the authenticator is set up', async () => {
    signedIn({ mustSetUpMfa: true, permissions: [P.Dashboard.View, P.User.View] });
    const router = renderApp('/people/users');

    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'), SLOW);
    expect(
      await screen.findByText('Set up an authenticator app to continue', {}, SLOW),
    ).toBeInTheDocument();
    await router.navigate('/dashboard');
    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'));
  });

  it('holds a user who must change their password on the profile page until they do', async () => {
    signedIn({ mustChangePassword: true, permissions: [P.Dashboard.View] });
    const router = renderApp('/dashboard');

    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'), SLOW);
    expect(router.state.location.search).toBe('?mustChange=1');
    expect(
      await screen.findByText('Change your password to continue', {}, SLOW),
    ).toBeInTheDocument();

    // Anywhere else sends them straight back.
    await router.navigate('/people/users');
    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'));

    server.use(
      mswHttp.post(apiPath('/auth/change-password'), () =>
        ok(
          makeSession(
            { accessToken: 'after-change' },
            { mustChangePassword: false, permissions: [P.Dashboard.View] },
          ),
        ),
      ),
    );
    const actor = userEvent.setup();
    await actor.type(await screen.findByLabelText(/Current password/, {}, SLOW), 'Admin@12345');
    await actor.type(screen.getByLabelText(/^New password(?! again)/), 'Better123');
    await actor.type(screen.getByLabelText(/New password again/), 'Better123');
    await actor.click(screen.getByRole('button', { name: 'Change password' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'), SLOW);
  });

  it('sends the user to the password form when the API answers 403 PASSWORD_CHANGE_REQUIRED', async () => {
    signedIn({ permissions: [P.Dashboard.View, P.Role.View] });
    server.use(
      mswHttp.get(apiPath('/roles/7'), () =>
        fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your password first.'),
      ),
      mswHttp.get(apiPath('/permissions'), () =>
        fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your password first.'),
      ),
    );
    const router = renderApp('/people/roles/7');

    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'), SLOW);
    expect(router.state.location.search).toBe('?mustChange=1');
  });
});

describe('users grid', () => {
  const USER_FIELDS = [
    'username',
    'fullName',
    'email',
    'roleName',
    'employeeName',
    'isActive',
    'isLockedOut',
    'lastLoginAt',
    'createdAt',
  ];

  /** The users grid's column access as the server merges it: `email` and `createdAt` hidden. */
  function usersAccess() {
    return {
      gridId: 'users',
      columns: USER_FIELDS.map((field) => ({
        field,
        allowedToView: field !== 'email' && field !== 'createdAt',
        displayName: null,
        sortOrder: null,
        width: null,
        aggregateType: null,
        isPinned: null,
        dataType:
          field === 'isActive' || field === 'isLockedOut'
            ? 'boolean'
            : field.endsWith('At')
              ? 'datetime'
              : 'string',
        filterable: true,
        sortable: true,
        exportable: true,
        aggregate: null,
      })),
      defaultSort: { column: 'fullName', direction: 'asc' },
      maxPageSize: 200,
      maxExportRows: 50000,
      exportable: false,
      lastModified: null,
    };
  }

  const USER_ROWS = [
    {
      id: 2,
      username: 'ayesha',
      fullName: 'Ayesha Khan',
      email: null,
      roleId: 4,
      roleName: 'Receptionist',
      employeeId: 7,
      employeeName: 'Ayesha Khan',
      isActive: true,
      isLockedOut: false,
      lastLoginAt: null,
      createdAt: '2026-09-01T10:00:00.000Z',
    },
    {
      id: 3,
      username: 'bilal',
      fullName: 'Bilal Ahmed',
      email: null,
      roleId: 3,
      roleName: 'Manager',
      employeeId: null,
      employeeName: null,
      isActive: true,
      isLockedOut: true,
      lastLoginAt: '2026-09-12T08:15:00.000Z',
      createdAt: '2026-09-02T10:00:00.000Z',
    },
  ];

  /** Every endpoint the users grid talks to, recording what it was asked and by whom. */
  function usersGridApi() {
    const calls = { rows: [] as URLSearchParams[], rowsAuth: [] as Array<string | null> };
    server.use(
      mswHttp.get(apiPath('/grid-column-access/me/users'), () => ok(usersAccess())),
      mswHttp.get(apiPath('/users'), ({ request }) => {
        calls.rows.push(new URL(request.url).searchParams);
        calls.rowsAuth.push(request.headers.get('Authorization'));
        return ok({
          data: USER_ROWS,
          totalRecords: 2,
          recordsFiltered: 2,
          currentPage: 1,
          pageSize: 50,
        });
      }),
      // Settings writes from the grid are accepted.
      mswHttp.put(apiPath('/grid-column-access/me'), () => ok({ saved: true })),
      mswHttp.get(apiPath('/grid-column-access/me/users/version'), () =>
        ok({ gridId: 'users', version: 'v1' }),
      ),
    );
    return calls;
  }

  it('loads column access and rows through the adapters, with no invented sort column (G-10)', async () => {
    signedIn({ permissions: [P.User.View, P.User.Update, P.Dashboard.View] });
    const api = usersGridApi();

    renderApp('/people/users');

    expect(await screen.findByText('bilal', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText('ayesha')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Users', level: 1 })).toBeInTheDocument();

    const first = api.rows[0]!;
    expect(first.get('startRow')).toBe('0');
    expect(first.get('endRow')).toBe('50');
    // G-10: the grid does not invent `id` as a sort; the server's default applies.
    expect(first.get('sortColumn') ?? 'fullName').toBe('fullName');
    expect(first.get('sortColumn')).not.toBe('id');
    // Lean payload: the visible columns are asked for, a column the user hid is not
    // (the server returns the row id regardless — docs/11 §0.1).
    const requested = first.get('columns')?.split(',') ?? [];
    expect(requested).toEqual(expect.arrayContaining(['username', 'fullName', 'roleName']));
    expect(requested).not.toContain('email');

    // No Export button: the column-access response says this grid is not exportable for the caller.
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
    // No "Add a user" for a user without User.Create.
    expect(screen.queryByRole('button', { name: 'Add a user' })).not.toBeInTheDocument();
    // The status renders inside the grid: locked out counts before active.
    const lockedRow = screen.getByText('bilal').closest('tr');
    expect(lockedRow).not.toBeNull();
    expect(within(lockedRow!).getByText('Locked')).toBeInTheDocument();
  });

  it('keeps a screen alive in its tab while another is open, and closes to the neighbour', async () => {
    signedIn({ permissions: [P.User.View, P.Role.View, P.Dashboard.View] });
    const api = usersGridApi();
    server.use(
      mswHttp.get(apiPath('/grid-column-access/me/roles'), () =>
        ok({
          gridId: 'roles',
          columns: [],
          defaultSort: { column: 'name', direction: 'asc' },
          maxPageSize: 200,
          maxExportRows: 50000,
          exportable: false,
          lastModified: null,
        }),
      ),
      mswHttp.get(apiPath('/roles'), () =>
        ok({ data: [], totalRecords: 0, recordsFiltered: 0, currentPage: 1, pageSize: 50 }),
      ),
    );
    const router = renderApp('/people/users');
    expect(await screen.findByText('bilal', {}, SLOW)).toBeInTheDocument();
    const rowsAsked = api.rows.length;

    const actor = userEvent.setup();
    const strip = screen.getByRole('tablist', { name: 'Open screens' });
    await actor.click(screen.getByRole('link', { name: 'Roles' }));
    expect(
      await screen.findByRole('heading', { name: 'Roles', level: 1 }, SLOW),
    ).toBeInTheDocument();
    // The users screen is hidden, not unmounted: no heading in the page, rows still there.
    expect(screen.queryByRole('heading', { name: 'Users', level: 1 })).not.toBeInTheDocument();
    expect(
      within(strip)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Dashboard', 'Users', 'Roles']);

    // Back to the users tab: the same grid, not a fresh one — nothing is fetched again.
    await actor.click(within(strip).getByRole('tab', { name: 'Users' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/people/users'));
    expect(screen.getByRole('heading', { name: 'Users', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('bilal')).toBeInTheDocument();
    expect(api.rows.length).toBe(rowsAsked);

    // Closing the active tab lands on its left-hand neighbour.
    await actor.click(screen.getByRole('button', { name: 'Close Users' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'), SLOW);
    expect(
      within(strip)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Dashboard', 'Roles']);
  });

  it('signs one person out and the next in on the same computer, grid and all', async () => {
    const first = {
      id: 1,
      fullName: 'Super Admin',
      permissions: [P.User.View, P.Dashboard.View],
    } satisfies Partial<MeDto>;
    // Signing out revokes the refresh cookie, as the server does: nothing after
    // it can quietly sign the first user back in.
    let signedOutOnServer = false;
    server.use(
      mswHttp.post(apiPath('/auth/refresh'), () =>
        signedOutOnServer
          ? fail(401, 'SESSION_EXPIRED', 'No session.')
          : ok(makeSession({ accessToken: 'first-token' }, first)),
      ),
      mswHttp.post(apiPath('/auth/logout'), () => {
        signedOutOnServer = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const api = usersGridApi();
    const router = renderApp('/people/users');

    expect(await screen.findByText('bilal', {}, SLOW)).toBeInTheDocument();
    expect(api.rowsAuth).toContain('Bearer first-token');

    // The grid providers are remounted per user (their column-access cache goes
    // with them — GridProviders.test.tsx); the sign-out and sign-in around that
    // remount must still land each person where they belong.
    const actor = userEvent.setup();
    await actor.click(screen.getByRole('button', { name: 'Account menu for Super Admin' }));
    await actor.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'), SLOW);
    expect(router.state.location.search).toBe('?returnUrl=%2Fpeople%2Fusers');
    const askedBeforeSignIn = api.rowsAuth.length;

    await signInAs(
      { id: 2, fullName: 'Ayesha Khan', permissions: [P.User.View] },
      { accessToken: 'second-token' },
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/people/users'), SLOW);
    expect(await screen.findByText('bilal', {}, SLOW)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Account menu for Ayesha Khan' }),
    ).toBeInTheDocument();
    // The second person's grid asks as the second person, never on the first one's token.
    const askedAfter = api.rowsAuth.slice(askedBeforeSignIn);
    expect(askedAfter.length).toBeGreaterThan(0);
    expect(askedAfter.every((header) => header === 'Bearer second-token')).toBe(true);
  });
});
