import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '@/hooks/useAuth';
import { apiPath, fail, server } from '@/test/server';
import { renderWithProviders } from '@/test/render';
import LoginPage from './Login';

/**
 * The page under the REAL session provider, so a sign-in goes through the real
 * client to MSW. The bootstrap refresh finds no cookie (401) first.
 */
function renderLogin() {
  server.use(
    mswHttp.post(apiPath('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')),
  );
  return renderWithProviders(
    <AuthProvider>
      <LoginPage />
    </AuthProvider>,
  );
}

async function signIn(username = 'ayesha', password = 'wrong-password') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Username'), username);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('Login page', () => {
  it("shows the server's INVALID_CREDENTIALS message", async () => {
    server.use(
      mswHttp.post(apiPath('/auth/login'), () =>
        fail(401, 'INVALID_CREDENTIALS', 'The username or password you entered is incorrect.'),
      ),
    );
    renderLogin();
    await signIn();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The username or password you entered is incorrect.',
    );
    // The password is cleared for the next attempt; the username stays.
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Username')).toHaveValue('ayesha');
  });

  it("shows the server's ACCOUNT_LOCKED message with when the lockout ends", async () => {
    server.use(
      mswHttp.post(apiPath('/auth/login'), () =>
        fail(401, 'ACCOUNT_LOCKED', 'This account is locked. Try again later.', {
          meta: { lockoutEndAt: '2026-09-13T09:30:00.000Z' },
        }),
      ),
    );
    renderLogin();
    await signIn();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This account is locked. Try again later.');
    expect(alert).toHaveTextContent(/It unlocks at 13\/09\/2026/);
  });

  it("shows the server's RATE_LIMITED message and holds the form for the wait", async () => {
    server.use(
      mswHttp.post(apiPath('/auth/login'), () =>
        fail(429, 'RATE_LIMITED', 'Too many sign-in attempts from this address.', {
          meta: { retryAfterSeconds: 42 },
        }),
      ),
    );
    renderLogin();
    await signIn();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Too many sign-in attempts from this address.');
    expect(alert).toHaveTextContent('Try again in 42 seconds.');
    expect(screen.getByRole('button', { name: /try again in \d+ seconds/i })).toBeDisabled();
  });

  it('validates the fields before asking the server', async () => {
    let called = false;
    server.use(
      mswHttp.post(apiPath('/auth/login'), () => {
        called = true;
        return fail(401, 'INVALID_CREDENTIALS', 'nope');
      }),
    );
    renderLogin();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Enter your username.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(called).toBe(false);
  });
});
