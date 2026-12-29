import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { GridProviders } from '@/components/grid/GridProviders';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import UserListPage from './UserListPage';

const SLOW = { timeout: 10_000 };

function column(field: string, dataType = 'string') {
  return {
    field,
    allowedToView: true,
    displayName: null,
    sortOrder: null,
    width: null,
    aggregateType: null,
    isPinned: null,
    dataType,
    filterable: true,
    sortable: true,
    exportable: true,
    aggregate: null,
  };
}

function renderUsers() {
  server.use(
    mswHttp.get(apiPath('/grid-column-access/me/users'), () =>
      ok({
        gridId: 'users',
        columns: [
          column('username'),
          column('fullName'),
          column('roleName'),
          column('isActive', 'boolean'),
        ],
        defaultSort: { column: 'fullName', direction: 'asc' },
        maxPageSize: 200,
        maxExportRows: 50000,
        exportable: false,
        lastModified: null,
      }),
    ),
    mswHttp.get(apiPath('/users'), () =>
      ok({
        data: [
          {
            id: 1,
            username: 'admin',
            fullName: 'Ayesha Khan',
            roleName: 'Super Admin',
            isActive: true,
            isSupport: false,
          },
          {
            id: 2,
            username: 'medicore-support',
            fullName: 'Medzivo Support',
            roleName: 'Super Admin',
            isActive: true,
            isSupport: true,
          },
        ],
        totalRecords: 2,
        recordsFiltered: 2,
        currentPage: 1,
        pageSize: 50,
      }),
    ),
  );
  return renderRoutes(
    [
      {
        path: '/people/users',
        element: (
          <GridProviders>
            <UserListPage />
          </GridProviders>
        ),
      },
      { path: '/people/users/:id/edit', element: <p>Editing a user</p> },
    ],
    {
      initialEntries: ['/people/users'],
      auth: fakeAuth(makeUser({ permissions: [P.User.View, P.User.Update, P.User.Delete] })),
    },
  );
}

describe('Users — the Medzivo Support account', () => {
  it('wears its badge, and opening it explains the account instead of editing it', async () => {
    const { router } = renderUsers();
    const actor = userEvent.setup();

    const support = await screen.findByText('medicore-support', {}, SLOW);
    const row = support.closest('tr')!;
    expect(within(row as HTMLElement).getAllByText('Medzivo Support').length).toBe(2);

    await actor.dblClick(support);
    const dialog = await screen.findByRole('dialog', { name: 'Medzivo Support' });
    expect(dialog).toHaveTextContent('Nobody signs in to it with a password');
    expect(router.state.location.pathname).toBe('/people/users');

    await actor.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await actor.dblClick(screen.getByText('admin'));
    expect(await screen.findByText('Editing a user')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/people/users/1/edit');
  });

  it('explains the account instead of asking to deactivate it', async () => {
    renderUsers();
    const actor = userEvent.setup();

    await actor.pointer({
      keys: '[MouseRight]',
      target: await screen.findByText('medicore-support', {}, SLOW),
    });
    await actor.click(await screen.findByText('Deactivate'));
    expect(await screen.findByRole('dialog', { name: 'Medzivo Support' })).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('Users: deactivating from the list', () => {
  it('asks first, and says that they can no longer sign in', async () => {
    renderUsers();
    const actor = userEvent.setup();

    await actor.pointer({
      keys: '[MouseRight]',
      target: await screen.findByText('admin', {}, SLOW),
    });
    await actor.click(await screen.findByText('Deactivate'));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      /signed out everywhere and cannot sign in/,
    );
  });
});
