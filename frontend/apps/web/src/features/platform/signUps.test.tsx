import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type { EmailSettingsDto, PlatformSettingsDto, PlatformUserDto, SignUpDto } from './types';

/**
 * The admin portal's side of signing up: the one mailbox Medzivo sends from, which is
 * switched on only after a message has actually gone, and the list of people who have asked for a
 * clinic — none of whom has one until they open the link.
 */

const SLOW = { timeout: 10_000 };
const at = (path: string) => apiPath(`/platform${path}`);

const OWNER: PlatformUserDto = {
  id: 1,
  email: 'owner@medzivo.test',
  fullName: 'Olivia Owner',
  isActive: true,
  mustChangePassword: false,
  hasAuthenticator: true,
  lastLoginAt: '2026-09-15T09:00:00.000Z',
  createdAt: '2026-09-01T10:00:00.000Z',
};

const SETTINGS: PlatformSettingsDto = {
  currency: 'PKR',
  defaultTrialDays: 14,
  graceDays: 7,
  closedClinicContact: 'support@medzivo.test',
  signUpOpen: true,
};

/** Filled in, never tried: everything a mailbox needs except proof that it works. */
const UNTRIED: EmailSettingsDto = {
  host: 'smtp.medzivo.test',
  port: 587,
  security: 'startTls',
  username: 'hello@medzivo.test',
  hasPassword: true,
  fromName: 'Medzivo',
  fromAddress: 'hello@medzivo.test',
  adminAddress: 'owner@medzivo.test',
  isEnabled: false,
  checkedAt: null,
  checkPassed: null,
  checkMessage: null,
  rowVersion: 'AAAAAAAAE00=',
};

const WAITING: SignUpDto = {
  id: 7,
  code: 'rahat-bakers',
  businessName: 'Rahat Bakers',
  contactName: 'Imran Rahat',
  email: 'imran@rahatbakers.test',
  phone: '0300 9876543',
  planId: 1,
  planName: 'Starter',
  askedAt: '2026-10-01T07:40:00.000Z',
  expiresAt: '2026-10-03T07:40:00.000Z',
  status: 'waiting',
  decidedAt: null,
  clinicId: null,
  reason: null,
};

const CREATED: SignUpDto = {
  ...WAITING,
  id: 6,
  code: 'ivorynights',
  businessName: 'Ivory Nights',
  contactName: 'Sana Tariq',
  email: 'sana@ivorynights.test',
  phone: null,
  status: 'created',
  decidedAt: '2026-09-28T13:11:00.000Z',
  clinicId: 4,
};

function signedIn() {
  server.use(
    mswHttp.post(at('/auth/refresh'), () =>
      ok({ accessToken: 'portal-token', expiresAt: '2026-10-01T18:00:00.000Z', user: OWNER }),
    ),
    mswHttp.get(at('/settings'), () => ok(SETTINGS)),
  );
}

function renderPortal(path: string) {
  const router = createMemoryRouter(platformRoutes, { initialEntries: [path] });
  render(
    <HostContext.Provider
      value={{
        mode: 'multi',
        kind: 'platform',
        baseDomain: 'medzivo.test',
        clinic: null,
        authenticator: true,
      }}
    >
      <QueryClientProvider client={createTestQueryClient()}>
        <ToastProvider>
          <PlatformAuthProvider>
            <SessionGate>
              <RouterProvider router={router} />
            </SessionGate>
          </PlatformAuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </HostContext.Provider>,
  );
  return router;
}

afterEach(() => setPlatformToken(null));

describe('the mailbox Medzivo sends from', () => {
  it('cannot be switched on until a test message goes, and a test that fails leaves it off', async () => {
    signedIn();
    let mailbox: EmailSettingsDto = UNTRIED;
    const tried: unknown[] = [];
    server.use(
      mswHttp.get(at('/email'), () => ok(mailbox)),
      mswHttp.post(at('/email/test'), async ({ request }) => {
        tried.push(await request.json());
        const ok1 = tried.length > 1;
        mailbox = {
          ...mailbox,
          checkedAt: '2026-10-01T10:12:00.000Z',
          checkPassed: ok1,
          checkMessage: ok1
            ? 'Sent to owner@medzivo.test. Look in that inbox.'
            : 'smtp.medzivo.test did not accept the username and password.',
        };
        return ok({ ok: ok1, message: mailbox.checkMessage, settings: mailbox });
      }),
      mswHttp.post(at('/email/enable'), () => {
        mailbox = { ...mailbox, isEnabled: true };
        return ok(mailbox);
      }),
    );
    renderPortal('/email');
    const actor = userEvent.setup();

    expect(await screen.findByText(/^Medzivo sends no email/, {}, SLOW)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch sending on' })).toBeDisabled();

    // A test that fails says why, and changes nothing.
    await actor.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(
      await screen.findByText('smtp.medzivo.test did not accept the username and password.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch sending on' })).toBeDisabled();

    // One that goes: now, and only now, it can be switched on.
    await actor.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(
      await screen.findByText('Sent to owner@medzivo.test. Look in that inbox.'),
    ).toBeInTheDocument();
    expect(tried).toEqual([{ to: 'owner@medzivo.test' }, { to: 'owner@medzivo.test' }]);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Switch sending on' })).toBeEnabled(),
    );

    await actor.click(screen.getByRole('button', { name: 'Switch sending on' }));
    expect(
      await screen.findByText(/^Medzivo’s own messages go out from hello@medzivo\.test/),
    ).toBeInTheDocument();
  });

  it('keeps the password to itself: it is never shown, and an empty box leaves the saved one alone', async () => {
    signedIn();
    const saved: Record<string, unknown>[] = [];
    server.use(
      mswHttp.get(at('/email'), () => ok(UNTRIED)),
      mswHttp.put(at('/email'), async ({ request }) => {
        saved.push((await request.json()) as Record<string, unknown>);
        return ok(UNTRIED);
      }),
    );
    renderPortal('/email');
    const actor = userEvent.setup();

    const password = await screen.findByLabelText(/^Password/, {}, SLOW);
    expect(password).toHaveValue('');
    expect(screen.getByText('Saved. Leave empty to keep it.')).toBeInTheDocument();

    // Nothing typed, nothing to save.
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await actor.type(screen.getByLabelText(/^Sender name/), ' UK');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fromName).toBe('Medzivo UK');
    expect(saved[0]!.password).toBeNull();
    expect(saved[0]!.host).toBe('smtp.medzivo.test');

    await actor.type(password, 'test-only-mailbox-secret');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]!.password).toBe('test-only-mailbox-secret');
  });
});

describe('who has asked for a clinic', () => {
  it('shows the waiting beside the done, and turning one down frees the address with a reason kept', async () => {
    signedIn();
    let signUps: SignUpDto[] = [WAITING, CREATED];
    const refused: unknown[] = [];
    server.use(
      mswHttp.get(at('/sign-ups'), () => ok(signUps)),
      mswHttp.post(at('/sign-ups/7/refuse'), async ({ request }) => {
        const body = (await request.json()) as { reason: string };
        refused.push(body);
        const answer: SignUpDto = {
          ...WAITING,
          status: 'refused',
          decidedAt: '2026-10-01T11:00:00.000Z',
          reason: body.reason,
        };
        signUps = [answer, CREATED];
        return ok(answer);
      }),
    );
    renderPortal('/sign-ups');
    const actor = userEvent.setup();

    expect(await screen.findByText('Rahat Bakers', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText('1 waiting to open their link')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    // The one that went through is a clinic now, and says so by linking to it.
    expect(screen.getByRole('link', { name: 'Ivory Nights' })).toHaveAttribute(
      'href',
      '/clinics/4',
    );

    await actor.click(screen.getByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Decline Rahat Bakers?' });
    expect(
      within(dialog).getByText(/The link sent to imran@rahatbakers.test stops working/),
    ).toBeInTheDocument();
    await actor.type(
      within(dialog).getByLabelText(/^Why, for your own records/),
      'A duplicate of the one we set up by hand.',
    );
    await actor.click(within(dialog).getByRole('button', { name: 'Decline' }));

    expect((await screen.findAllByText('Sign-up declined.')).length).toBeGreaterThan(0);
    expect(refused).toEqual([{ reason: 'A duplicate of the one we set up by hand.' }]);
    expect(
      await screen.findByText('A duplicate of the one we set up by hand.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/waiting to open their link/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  it('says so when the website is not taking sign-ups at all', async () => {
    server.use(
      mswHttp.post(at('/auth/refresh'), () =>
        ok({ accessToken: 'portal-token', expiresAt: '2026-10-01T18:00:00.000Z', user: OWNER }),
      ),
      mswHttp.get(at('/settings'), () => ok({ ...SETTINGS, signUpOpen: false })),
      mswHttp.get(at('/sign-ups'), () => ok([])),
    );
    renderPortal('/sign-ups');

    expect(
      await screen.findByText('The website is not taking sign-ups', {}, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByText('Nobody has signed up yet')).toBeInTheDocument();
  });

  it('reports a sign-up the server will not answer for', async () => {
    signedIn();
    server.use(
      mswHttp.get(at('/sign-ups'), () =>
        fail(500, 'INTERNAL_ERROR', 'Something went wrong on our side.'),
      ),
    );
    renderPortal('/sign-ups');

    expect(await screen.findByRole('button', { name: /try again/i }, SLOW)).toBeInTheDocument();
  });
});
