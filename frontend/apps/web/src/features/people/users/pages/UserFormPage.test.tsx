import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { BRANCH_ITEMS, lookupHandler } from '@/test/lookups';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import type { UserDto } from '../types';
import UserFormPage from './UserFormPage';

const SANA: UserDto = {
  id: 7,
  username: 'sana',
  fullName: 'Sana Iqbal',
  email: null,
  roleId: 3,
  roleName: 'Nurse',
  employeeId: null,
  employeeName: null,
  isActive: true,
  mustChangePassword: false,
  hasAuthenticator: false,
  allBranches: true,
  branchIds: [],
  lockoutEndAt: null,
  lastLoginAt: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: null,
  rowVersion: 'AAAAAAAAF00=',
};

function open(user: UserDto = SANA, authenticator = true) {
  let current = user;
  server.use(
    mswHttp.get(apiPath('/users/7'), () => ok(current)),
    lookupHandler('/roles/lookup', [
      { value: '3', label: 'Nurse', badge: null, hint: null, disabled: false },
    ]),
    lookupHandler('/employees/lookup', []),
    lookupHandler('/branches/lookup', BRANCH_ITEMS),
  );
  renderRoutes(
    [
      { path: '/people/users/:id/edit', element: <UserFormPage /> },
      { path: '/people/users', element: <p>The list</p> },
    ],
    {
      initialEntries: ['/people/users/7/edit'],
      auth: fakeAuth(makeUser({ permissions: [P.User.View, P.User.Update] })),
      host: { authenticator },
    },
  );
  return { change: (next: Partial<UserDto>) => (current = { ...current, ...next }) };
}

describe('editing a user', () => {
  it('says that it is an edit, of whom, and whether the work is saved', async () => {
    open();
    const actor = userEvent.setup();

    expect(await screen.findByRole('heading', { name: 'Edit user' })).toBeInTheDocument();
    expect(await screen.findByText('Sana Iqbal')).toBeInTheDocument();
    expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument();

    await actor.type(screen.getByLabelText(/^Full name/), ' Khan');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    'offers to reset an authenticator only where the server uses one (%s)',
    async (uses, count) => {
      open({ ...SANA, hasAuthenticator: true }, uses);
      const actor = userEvent.setup();
      await actor.click(await screen.findByRole('button', { name: 'More for Sana Iqbal' }));
      expect(await screen.findByRole('menuitem', { name: 'Deactivate' })).toBeInTheDocument();
      expect(screen.queryAllByRole('menuitem', { name: 'Reset authenticator' })).toHaveLength(
        count,
      );
    },
  );

  it('has nothing to save when a branch is taken out and put back', async () => {
    open({ ...SANA, allBranches: false, branchIds: [1, 2] });
    const actor = userEvent.setup();
    const save = await screen.findByRole('button', { name: 'Save changes' });
    await actor.click(await screen.findByRole('button', { name: /Remove Main clinic/ }));
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();

    await actor.click(screen.getByRole('combobox', { name: /^Branches/ }));
    await actor.click(await screen.findByRole('option', { name: /Main clinic/ }));
    expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it('says so when somebody else saved first, and loads what they saved', async () => {
    const page = open();
    server.use(
      mswHttp.put(apiPath('/users/7'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'This record was changed by someone else.'),
      ),
    );
    const actor = userEvent.setup();

    const name = await screen.findByLabelText(/^Full name/);
    await actor.clear(name);
    await actor.type(name, 'Sana I. Khan');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Somebody else changed this meanwhile');
    // The Save button is at the foot of the page: the reader is taken to the notice.
    expect(notice.parentElement).toHaveFocus();
    expect(name).toHaveValue('Sana I. Khan');

    page.change({ fullName: 'Sana Iqbal Malik', rowVersion: 'AAAAAAAAF10=' });
    await actor.click(within(notice).getByRole('button', { name: 'Load the latest' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Full name/)).toHaveValue('Sana Iqbal Malik'),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps what was typed when the latest cannot be read', async () => {
    open();
    server.use(
      mswHttp.put(apiPath('/users/7'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'This record was changed by someone else.'),
      ),
    );
    const actor = userEvent.setup();

    await actor.type(await screen.findByLabelText(/^Full name/), ' Khan');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    const notice = await screen.findByRole('alert');

    server.use(
      mswHttp.get(apiPath('/users/7'), () => fail(500, 'INTERNAL_ERROR', 'The server is busy.')),
    );
    await actor.click(within(notice).getByRole('button', { name: 'Load the latest' }));

    expect(await screen.findAllByText(/The server is busy/)).not.toHaveLength(0);
    expect(screen.getByLabelText(/^Full name/)).toHaveValue('Sana Iqbal Khan');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
  });

  it.each([
    [true, 'Deactivate', /signed out everywhere and cannot sign in/, 'deactivate'],
    [false, 'Activate', /can sign in again/, 'activate'],
  ] as const)(
    'asks before it changes who can sign in (active: %s)',
    async (isActive, act, says, path) => {
      open({ ...SANA, isActive });
      const asked: string[] = [];
      server.use(
        mswHttp.post(apiPath(`/users/7/${path}`), () => {
          asked.push(path);
          return ok({ ...SANA, isActive: !isActive, rowVersion: 'AAAAAAAAF10=' });
        }),
      );
      const actor = userEvent.setup();

      await actor.type(await screen.findByLabelText(/^Full name/), ' Khan');
      await actor.click(screen.getByRole('button', { name: /More.*Sana Iqbal/i }));
      await actor.click(await screen.findByRole('menuitem', { name: act }));

      const question = await screen.findByRole('alertdialog', { name: `${act} Sana Iqbal?` });
      expect(question).toHaveTextContent(says);
      expect(question).toHaveTextContent('What you typed on this page is not saved');
      expect(asked).toEqual([]);

      await actor.click(within(question).getByRole('button', { name: act }));
      await waitFor(() => expect(asked).toEqual([path]));
    },
  );
});
