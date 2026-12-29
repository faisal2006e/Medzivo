import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import ProfilePage from './ProfilePage';

const open = (authenticator: boolean, mustSetUpMfa = false) =>
  renderRoutes([{ path: '/profile', element: <ProfilePage /> }], {
    initialEntries: ['/profile'],
    auth: fakeAuth(makeUser({ mustSetUpMfa })),
    host: { authenticator },
  });

describe('the profile page', () => {
  it('offers the authenticator where the server uses one', async () => {
    open(true);
    expect(await screen.findByRole('heading', { name: 'Authenticator app' })).toBeInTheDocument();
  });

  it('leaves it out where the server does not, and keeps the password', async () => {
    open(false);
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/authenticator/i);
  });

  it('offers it to whoever has to set one up, though the page was opened before the server used any', async () => {
    open(false, true);
    expect(await screen.findByText('Set up an authenticator app to continue')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Authenticator app' })).toBeInTheDocument();
  });
});
