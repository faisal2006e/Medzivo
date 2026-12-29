import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { P } from '@/types/permissions';
import { RequirePermission } from './RequirePermission';

function renderGuarded(
  permissions: string[],
  requirement: Parameters<typeof RequirePermission>[0]['permission'],
) {
  return renderRoutes(
    [
      {
        path: '/people/users',
        element: (
          <RequirePermission permission={requirement}>
            <h1>Users page</h1>
          </RequirePermission>
        ),
      },
    ],
    { initialEntries: ['/people/users'], auth: fakeAuth(makeUser({ permissions })) },
  );
}

describe('RequirePermission', () => {
  it('renders the page when the user holds the permission', () => {
    renderGuarded([P.User.View], P.User.View);
    expect(screen.getByRole('heading', { name: 'Users page' })).toBeInTheDocument();
  });

  it('renders the 403 page in place, naming the missing permission', () => {
    const { router } = renderGuarded([P.Dashboard.View], P.User.View);

    expect(screen.queryByRole('heading', { name: 'Users page' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /don't have access/i })).toBeInTheDocument();
    // In the words of the Roles page, not the code.
    expect(screen.getByText('View users')).toBeInTheDocument();
    // Not a silent redirect: the address is still the one that was asked for.
    expect(router.state.location.pathname).toBe('/people/users');
  });

  it('names every permission of an any-of requirement', () => {
    renderGuarded([], [P.Report.Patients, P.Report.Clinical]);
    expect(screen.getByText('Run patient and appointment reports')).toBeInTheDocument();
    expect(
      screen.getByText('Run consultation, diagnosis and prescription reports'),
    ).toBeInTheDocument();
    expect(screen.getByText(/one of the permissions below/i)).toBeInTheDocument();
  });

  it('passes an any-of requirement when one permission is held', () => {
    renderGuarded([P.Report.Clinical], [P.Report.Patients, P.Report.Clinical]);
    expect(screen.getByRole('heading', { name: 'Users page' })).toBeInTheDocument();
  });
});
