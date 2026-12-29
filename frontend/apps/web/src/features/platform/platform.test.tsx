import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type {
  PaymentDto,
  PlanDto,
  PlatformDashboardDto,
  PlatformSessionDto,
  PlatformUserDto,
  ClinicDto,
  ClinicListItem,
  SupportSessionDto,
} from './types';

/**
 * The admin portal against MSW (docs/21): signing in with an authenticator — set up from a QR
 * code the first time — and the work done there: clinics, their payments, the people who run it.
 */

const SLOW = { timeout: 10_000 };
const at = (path: string) => apiPath(`/platform${path}`);

const OWNER: PlatformUserDto = {
  id: 1,
  email: 'owner@medicore.test',
  fullName: 'Olivia Owner',
  isActive: true,
  mustChangePassword: false,
  hasAuthenticator: true,
  lastLoginAt: '2026-09-15T09:00:00.000Z',
  createdAt: '2026-09-01T10:00:00.000Z',
};

function session(
  user: Partial<PlatformUserDto> = {},
  accessToken = 'portal-token',
): PlatformSessionDto {
  return { accessToken, expiresAt: '2026-09-15T18:00:00.000Z', user: { ...OWNER, ...user } };
}

const PLANS: PlanDto[] = [
  {
    id: 1,
    name: 'Standard',
    monthlyPrice: '29.0000',
    maxBranches: 2,
    maxDoctors: 4,
    maxUsers: 10,
    description: null,
    isActive: true,
    clinicCount: 3,
    rowVersion: 'AAAA',
  },
  {
    id: 2,
    name: 'Pro',
    monthlyPrice: '59.0000',
    maxBranches: null,
    maxDoctors: null,
    maxUsers: null,
    description: 'No limits',
    isActive: true,
    clinicCount: 1,
    rowVersion: 'AAAB',
  },
];

const LIST_ITEM: ClinicListItem = {
  id: 4,
  code: 'greenfield',
  name: 'Greenfield Stores',
  address: 'https://greenfield.medicore.test',
  status: 'trial',
  planName: 'Standard',
  monthlyPrice: '29.0000',
  trialEndsAt: '2026-09-19',
  paidUntil: null,
  readOnlyFrom: null,
  contactName: 'Sara Khan',
  createdAt: '2026-09-05T10:00:00.000Z',
};

const CLINIC: ClinicDto = {
  id: 4,
  code: 'greenfield',
  name: 'Greenfield Stores',
  address: 'https://greenfield.medicore.test',
  status: 'trial',
  planId: 1,
  planName: 'Standard',
  monthlyPrice: '29.0000',
  limits: { branches: 2, doctors: 4, users: 10 },
  limitOverrides: { branches: null, doctors: null, users: null },
  trialEndsAt: '2026-09-19',
  paidUntil: null,
  pastDueSince: null,
  readOnlyFrom: null,
  statusReason: null,
  contactName: 'Sara Khan',
  contactEmail: 'sara@greenfield.test',
  contactPhone: null,
  notes: null,
  databaseName: 'MediCore_Clinic_greenfield',
  createdAt: '2026-09-05T10:00:00.000Z',
  rowVersion: 'AAAAAAAAB9E=',
};

const DASHBOARD: PlatformDashboardDto = {
  clinics: { total: 5, trial: 2, active: 1, pastDue: 1, readOnly: 1, suspended: 0, cancelled: 0 },
  monthlyRevenue: '349.0000',
  currency: 'GBP',
  trialsEnding: [LIST_ITEM],
  pastDue: [],
  recent: [LIST_ITEM],
};

/** What every signed-in page asks for. */
function portalBasics() {
  server.use(
    mswHttp.get(at('/settings'), () =>
      ok({
        currency: 'GBP',
        defaultTrialDays: 14,
        graceDays: 7,
        closedClinicContact: 'help@medicore.test',
      }),
    ),
    mswHttp.get(at('/plans'), () => ok(PLANS)),
    mswHttp.get(at('/dashboard'), () => ok(DASHBOARD)),
    // What the dashboard counts beside its own figures.
    mswHttp.get(at('/transfers'), () => ok([])),
    mswHttp.get(at('/plan-requests'), () => ok([])),
    mswHttp.get(at('/sign-ups'), () => ok([])),
    mswHttp.get(at('/backups'), () =>
      ok({ problem: null, overdue: true, lastSucceeded: null, runs: [] }),
    ),
    mswHttp.get(at('/clinics'), () => ok({ items: [LIST_ITEM], total: 1 })),
  );
}

function signedOut() {
  server.use(mswHttp.post(at('/auth/refresh'), () => fail(401, 'SESSION_EXPIRED', 'No session.')));
}

function signedIn(user: Partial<PlatformUserDto> = {}) {
  server.use(mswHttp.post(at('/auth/refresh'), () => ok(session(user))));
}

function renderPortal(path = '/', authenticator = true) {
  const router = createMemoryRouter(platformRoutes, { initialEntries: [path] });
  render(
    <HostContext.Provider
      value={{
        mode: 'multi',
        kind: 'platform',
        baseDomain: 'medicore.test',
        clinic: null,
        authenticator,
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

async function typePassword(email = 'owner@medicore.test', password = 'Portal-Keeper-1234') {
  const actor = userEvent.setup();
  await actor.type(await screen.findByLabelText('Email', {}, SLOW), email);
  await actor.type(screen.getByLabelText('Password'), password);
  await actor.click(screen.getByRole('button', { name: 'Sign in' }));
  return actor;
}

afterEach(() => {
  setPlatformToken(null);
});

describe('signing in to the admin portal', () => {
  it('sets up an authenticator from a QR code at the first sign-in, then replaces the one-time password', async () => {
    signedOut();
    portalBasics();
    const bodies: Record<string, unknown> = {};
    server.use(
      mswHttp.post(at('/auth/login'), async ({ request }) => {
        bodies.login = await request.json();
        return ok({
          step: 'setup',
          setupToken: 'setup-1',
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri:
            'otpauth://totp/Medzivo:owner%40medicore.test?secret=JBSWY3DPEHPK3PXP&issuer=Medzivo',
        });
      }),
      mswHttp.post(at('/auth/setup'), async ({ request }) => {
        bodies.setup = await request.json();
        return ok(session({ mustChangePassword: true }, 'first-token'));
      }),
      mswHttp.post(at('/auth/change-password'), async ({ request }) => {
        bodies.change = { body: await request.json(), auth: request.headers.get('Authorization') };
        return ok(session({}, 'second-token'));
      }),
    );
    const router = renderPortal('/clinics');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));

    const actor = await typePassword('owner@medicore.test', 'First-Keeper-24680');
    expect(bodies.login).toEqual({ email: 'owner@medicore.test', password: 'First-Keeper-24680' });

    expect(
      await screen.findByRole('heading', { name: 'Set up your authenticator app' }, SLOW),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: 'QR code for the authenticator app' }, SLOW),
    ).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/));
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    // Copied as the app wants it, without the spaces it is shown with.
    await actor.click(screen.getByRole('button', { name: 'Copy: Set-up key' }));
    expect(await navigator.clipboard.readText()).toBe('JBSWY3DPEHPK3PXP');

    // Five digits are not a code; six are, spaces and all.
    await actor.type(screen.getByLabelText('6-digit code'), '12345');
    await actor.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText('Enter the 6 digits the app shows.')).toBeInTheDocument();
    await actor.type(screen.getByLabelText('6-digit code'), '6');
    await actor.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(bodies.setup).toEqual({ setupToken: 'setup-1', code: '123456' }));

    // A one-time password opens nothing but the form that replaces it.
    expect(
      await screen.findByRole('heading', { name: 'Choose your own password' }, SLOW),
    ).toBeInTheDocument();
    await actor.type(screen.getByLabelText(/Current password/), 'First-Keeper-24680');
    await actor.type(screen.getByLabelText(/^New password(?! again)/), 'short1');
    await actor.type(screen.getByLabelText(/New password again/), 'short1');
    await actor.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Use at least 12 characters.')).toBeInTheDocument();
    expect(bodies.change).toBeUndefined();

    await actor.clear(screen.getByLabelText(/^New password(?! again)/));
    await actor.clear(screen.getByLabelText(/New password again/));
    await actor.type(screen.getByLabelText(/^New password(?! again)/), 'Medzivo-Keeper-97531');
    await actor.type(screen.getByLabelText(/New password again/), 'Medzivo-Keeper-97531');
    await actor.click(screen.getByRole('button', { name: 'Save and continue' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/clinics'), SLOW);
    expect(bodies.change).toEqual({
      body: { currentPassword: 'First-Keeper-24680', newPassword: 'Medzivo-Keeper-97531' },
      auth: 'Bearer first-token',
    });
  });

  it('refuses a wrong code, then signs in with the right one', async () => {
    signedOut();
    portalBasics();
    let attempts = 0;
    server.use(
      mswHttp.post(at('/auth/login'), () => ok({ step: 'code', challengeToken: 'challenge-1' })),
      mswHttp.post(at('/auth/code'), () => {
        attempts += 1;
        return attempts === 1
          ? fail(401, 'INVALID_CODE', 'That code is not right, or it has been used.')
          : ok(session());
      }),
    );
    const router = renderPortal('/login');
    const actor = await typePassword();

    expect(
      await screen.findByRole(
        'heading',
        { name: 'Enter the code from your authenticator app' },
        SLOW,
      ),
    ).toBeInTheDocument();
    await actor.type(screen.getByLabelText('6-digit code'), '000000');
    await actor.click(screen.getByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByText('That code is not right, or it has been used.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');

    await actor.type(screen.getByLabelText('6-digit code'), '654321');
    await actor.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'), SLOW);
    expect(
      await screen.findByRole('heading', { name: 'Dashboard', level: 1 }, SLOW),
    ).toBeInTheDocument();
  });

  it('starts again from the password when the code step has expired', async () => {
    signedOut();
    server.use(
      mswHttp.post(at('/auth/login'), () => ok({ step: 'code', challengeToken: 'challenge-1' })),
      mswHttp.post(at('/auth/code'), () =>
        fail(401, 'SESSION_EXPIRED', 'The sign-in took too long. Start again.'),
      ),
    );
    renderPortal('/login');
    const actor = await typePassword();
    await actor.type(await screen.findByLabelText('6-digit code', {}, SLOW), '123456');
    await actor.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('The sign-in took too long. Start again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('opens after the password alone where the server uses no authenticator', async () => {
    signedOut();
    portalBasics();
    server.use(mswHttp.post(at('/auth/login'), () => ok({ step: 'signedIn', session: session() })));
    const router = renderPortal('/login', false);
    await typePassword();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'), SLOW);
    expect(
      await screen.findByRole('heading', { name: 'Dashboard', level: 1 }, SLOW),
    ).toBeInTheDocument();
  });

  it('shows the lockout the server reports', async () => {
    signedOut();
    server.use(
      mswHttp.post(at('/auth/login'), () =>
        fail(403, 'ACCOUNT_LOCKED', 'This account is locked.', {
          meta: { lockoutEndAt: '2026-09-15T12:30:00.000Z' },
        }),
      ),
    );
    renderPortal('/login');
    await typePassword();
    expect(await screen.findByText('This account is locked.')).toBeInTheDocument();
    // 12:30 UTC on the UK's clock (British Summer Time).
    expect(screen.getByText(/13:30/)).toBeInTheDocument();
  });

  it('refreshes an expired access token once and repeats the request', async () => {
    portalBasics();
    let refreshes = 0;
    const seen: Array<string | null> = [];
    server.use(
      mswHttp.post(at('/auth/refresh'), () => {
        refreshes += 1;
        return ok(session({}, `token-${refreshes}`));
      }),
      mswHttp.get(at('/dashboard'), ({ request }) => {
        const auth = request.headers.get('Authorization');
        seen.push(auth);
        return auth === 'Bearer token-1'
          ? fail(401, 'UNAUTHORIZED', 'Authentication required.')
          : ok(DASHBOARD);
      }),
    );
    renderPortal('/');
    expect(await screen.findByText('£349.00', {}, SLOW)).toBeInTheDocument();
    expect(seen).toEqual(['Bearer token-1', 'Bearer token-2']);
    expect(refreshes).toBe(2);
  });
});

describe('the portal', () => {
  it('shows the clinics in each state, the month’s revenue in the platform’s currency, and what needs a look', async () => {
    signedIn();
    portalBasics();
    renderPortal('/');
    expect(await screen.findByText('£349.00', {}, SLOW)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Trials ending within 7 days' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Greenfield Stores' })[0]).toHaveAttribute(
      'href',
      '/clinics/4',
    );
    expect(screen.getByRole('link', { name: /Olivia Owner/ })).toHaveAttribute('href', '/account');
    // What waits for somebody, each line opening where it is dealt with.
    expect(
      await screen.findByRole('link', { name: /1\s*Backup problems.*No backup has succeeded/ }),
    ).toHaveAttribute('href', '/backups');
    expect(screen.getByRole('link', { name: /0\s*Bank transfers to check/ })).toHaveAttribute(
      'href',
      '/payments',
    );
  });

  it('creates a clinic with the address its name suggests, and shows the one-time password once', async () => {
    signedIn();
    portalBasics();
    let created: unknown = null;
    server.use(
      mswHttp.get(at('/clinics/check-code'), ({ request }) =>
        ok({
          available: new URL(request.url).searchParams.get('code') !== 'taken',
          reason: 'In use.',
        }),
      ),
      mswHttp.post(at('/clinics'), async ({ request }) => {
        created = await request.json();
        return ok(
          {
            clinic: { ...CLINIC, code: 'greenfield-stores', name: 'Greenfield Stores' },
            address: 'https://greenfield-stores.medicore.test',
            adminUsername: 'admin',
            oneTimePassword: 'Xy7#pQ2-mN9?kL4a',
          },
          201,
        );
      }),
    );
    renderPortal('/clinics/new');
    const actor = userEvent.setup();
    await actor.type(await screen.findByLabelText(/^Clinic name/, {}, SLOW), 'Greenfield Stores');
    expect(screen.getByLabelText(/^Address/)).toHaveValue('greenfield-stores');
    expect(await screen.findByText('Available', {}, SLOW)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Trial days/)).toHaveValue('14'));

    await actor.click(screen.getByRole('button', { name: 'Create clinic' }));
    expect(
      await screen.findByRole('heading', { name: 'Greenfield Stores is ready' }, SLOW),
    ).toBeInTheDocument();
    expect(created).toEqual({
      code: 'greenfield-stores',
      name: 'Greenfield Stores',
      planId: 1,
      trialDays: 14,
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      notes: null,
    });
    expect(screen.getByLabelText('One-time password')).toHaveTextContent('Xy7#pQ2-mN9?kL4a');
    expect(screen.getByRole('link', { name: 'Open the clinic' })).toHaveAttribute(
      'href',
      'https://greenfield-stores.medicore.test',
    );
    expect(screen.getByText('admin')).toBeInTheDocument();
  });

  it('records a payment at the plan’s price for the months paid, and says until when', async () => {
    signedIn();
    portalBasics();
    let recorded: Record<string, unknown> | null = null;
    const payment: PaymentDto = {
      id: 9,
      amount: '87.00',
      paidOn: '2026-09-15',
      method: 'card',
      reference: 'INV-0042',
      months: 3,
      paidUntilAfter: '2026-12-19',
      note: null,
      recordedBy: 'owner@medicore.test',
      recordedAt: '2026-09-15T10:00:00.000Z',
      voidedAt: null,
      voidReason: null,
    };
    server.use(
      mswHttp.get(at('/clinics/4'), () => ok(CLINIC)),
      mswHttp.get(at('/clinics/4/payments'), () => ok(recorded ? [payment] : [])),
      mswHttp.post(at('/clinics/4/payments'), async ({ request }) => {
        recorded = (await request.json()) as Record<string, unknown>;
        return ok(
          { payment, clinic: { ...CLINIC, status: 'active', paidUntil: '2026-12-19' } },
          201,
        );
      }),
    );
    renderPortal('/clinics/4');
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'Record payment' }, SLOW));

    const dialog = await screen.findByRole('dialog', { name: 'Record a payment' });
    const months = within(dialog).getByLabelText(/^Months/);
    await actor.clear(months);
    await actor.type(months, '3');
    await waitFor(() => expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue('87.00'));
    // The trial ends 19 Sep: three months from the 20th.
    expect(
      within(dialog).getByText('Once recorded, the clinic is paid until 19/12/2026.'),
    ).toBeInTheDocument();
    await actor.type(within(dialog).getByLabelText(/^Reference/), 'INV-0042');
    await actor.click(within(dialog).getByRole('button', { name: 'Record' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), SLOW);
    expect(recorded).toMatchObject({
      amount: '87.00',
      months: 3,
      method: 'bankTransfer',
      reference: 'INV-0042',
    });
    expect(recorded!.paidOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The toast, and its announcement for a screen reader.
    expect((await screen.findAllByText('Payment recorded.')).length).toBeGreaterThan(0);
    expect(await screen.findByText('INV-0042', {}, SLOW)).toBeInTheDocument();
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
  });

  it('suspends a clinic only with a reason', async () => {
    signedIn();
    portalBasics();
    let reason: unknown = null;
    server.use(
      mswHttp.get(at('/clinics/4'), () => ok(CLINIC)),
      mswHttp.post(at('/clinics/4/suspend'), async ({ request }) => {
        reason = await request.json();
        return ok({ ...CLINIC, status: 'suspended', statusReason: 'Asked to pause' });
      }),
    );
    renderPortal('/clinics/4');
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'More actions' }, SLOW));
    await actor.click(screen.getByRole('menuitem', { name: 'Suspend' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Suspend Greenfield Stores?' });
    await actor.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    expect(within(dialog).getByText('This field is required.')).toBeInTheDocument();
    expect(reason).toBeNull();

    await actor.type(within(dialog).getByLabelText(/Reason/), 'Asked to pause');
    await actor.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(reason).toEqual({ reason: 'Asked to pause' }));
    expect((await screen.findAllByText('The clinic is suspended.')).length).toBeGreaterThan(0);
    expect(screen.getByText('Asked to pause')).toBeInTheDocument();
  });

  it('gives a locked-out clinic admin a one-time password, shown once', async () => {
    signedIn();
    portalBasics();
    let resets = 0;
    server.use(
      mswHttp.get(at('/clinics/4'), () => ok(CLINIC)),
      mswHttp.post(at('/clinics/4/reset-admin-password'), () => {
        resets += 1;
        return ok({
          address: 'https://greenfield.medicore.test',
          username: 'admin',
          oneTimePassword: 'Rz8!kQ3-wT6#bN2m',
        });
      }),
    );
    renderPortal('/clinics/4');
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'More actions' }, SLOW));
    await actor.click(screen.getByRole('menuitem', { name: 'Reset the admin’s password' }));

    // Asked first: it signs the admin out everywhere.
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Reset the password of Greenfield Stores’s admin?',
    });
    expect(resets).toBe(0);
    await actor.click(within(confirm).getByRole('button', { name: 'Reset the password' }));

    const shown = await screen.findByRole(
      'dialog',
      { name: 'A one-time password for Greenfield Stores’s admin' },
      SLOW,
    );
    expect(resets).toBe(1);
    expect(within(shown).getByLabelText('One-time password')).toHaveTextContent('Rz8!kQ3-wT6#bN2m');
    expect(within(shown).getByText('admin')).toBeInTheDocument();
    expect(
      within(shown).getByRole('link', { name: 'https://greenfield.medicore.test' }),
    ).toBeInTheDocument();

    // Closed, it is gone for good.
    await actor.click(within(shown).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(screen.queryByText('Rz8!kQ3-wT6#bN2m')).not.toBeInTheDocument());
  });

  it('goes into a clinic as Medzivo Support only with a reason, hands over the link once, and ends a visit', async () => {
    signedIn();
    portalBasics();
    const started: unknown[] = [];
    const ended: number[] = [];
    const visit: SupportSessionDto = {
      id: 9,
      staffName: 'Olivia Owner',
      staffEmail: 'owner@medicore.test',
      reason: 'The owner asked why receipts print twice',
      status: 'waiting',
      createdAt: new Date().toISOString(),
      codeExpiresAt: new Date(Date.now() + 120_000).toISOString(),
      enteredAt: null,
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      endedAt: null,
      endedBy: null,
    };
    let visits: SupportSessionDto[] = [];
    server.use(
      mswHttp.get(at('/clinics/4'), () => ok(CLINIC)),
      mswHttp.get(at('/clinics/4/activity'), () => ok([])),
      mswHttp.get(at('/clinics/4/support-sessions'), () => ok(visits)),
      mswHttp.post(at('/clinics/4/support-sessions'), async ({ request }) => {
        started.push(await request.json());
        visits = [visit];
        return ok(
          {
            id: 9,
            enterUrl: 'https://greenfield.medicore.test/support#code=secret-code-123',
            linkExpiresAt: visit.codeExpiresAt,
            endsAt: visit.endsAt,
          },
          201,
        );
      }),
      mswHttp.post(at('/clinics/4/support-sessions/9/end'), () => {
        ended.push(9);
        visits = [
          {
            ...visit,
            status: 'ended',
            endedAt: new Date().toISOString(),
            endedBy: 'Medzivo admin portal (owner@medicore.test)',
          },
        ];
        return ok(visits[0]);
      }),
    );
    renderPortal('/clinics/4');
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole('button', { name: 'More actions' }, SLOW));
    await actor.click(screen.getByRole('menuitem', { name: 'Sign in as Medzivo Support' }));

    // The clinic reads the reason: a word or two is not one.
    const ask = await screen.findByRole('alertdialog', {
      name: 'Sign in to Greenfield Stores as Medzivo Support?',
    });
    await actor.type(within(ask).getByLabelText(/Why are you going in/), 'Help');
    await actor.click(within(ask).getByRole('button', { name: 'Create link' }));
    expect(
      within(ask).getByText('Say why in at least 10 characters: the clinic reads it.'),
    ).toBeInTheDocument();
    expect(started).toEqual([]);
    await actor.clear(within(ask).getByLabelText(/Why are you going in/));
    await actor.type(
      within(ask).getByLabelText(/Why are you going in/),
      'The owner asked why receipts print twice',
    );
    await actor.click(within(ask).getByRole('button', { name: 'Create link' }));

    // The link is a way in: one button opens it in a new tab, and it is never shown to copy.
    const link = await screen.findByRole(
      'dialog',
      { name: 'Open Greenfield Stores as Medzivo Support' },
      SLOW,
    );
    expect(started).toEqual([{ reason: 'The owner asked why receipts print twice' }]);
    const open = within(link).getByRole('link', { name: 'Open the clinic' });
    expect(open).toHaveAttribute(
      'href',
      'https://greenfield.medicore.test/support#code=secret-code-123',
    );
    expect(open).toHaveAttribute('target', '_blank');
    expect(open.getAttribute('rel')).toContain('noopener');
    expect(screen.queryByText(/secret-code-123/)).not.toBeInTheDocument();

    // Closed, the clinic's visits show it — and it can be ended from here.
    await actor.click(within(link).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(await screen.findByText('Link not used yet', {}, SLOW)).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'End' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'End the visit by Olivia Owner?',
    });
    await actor.click(within(confirm).getByRole('button', { name: 'End' }));
    await waitFor(() => expect(ended).toEqual([9]));
    expect(
      await screen.findByText('by Medzivo admin portal (owner@medicore.test)', {}, SLOW),
    ).toBeInTheDocument();
  });

  it('adds a person and shows their one-time password once', async () => {
    signedIn();
    portalBasics();
    const people: PlatformUserDto[] = [OWNER];
    server.use(
      mswHttp.get(at('/users'), () => ok(people)),
      mswHttp.post(at('/users'), async ({ request }) => {
        const body = (await request.json()) as { email: string; fullName: string };
        const user = {
          ...OWNER,
          id: 2,
          email: body.email,
          fullName: body.fullName,
          hasAuthenticator: false,
          mustChangePassword: true,
          lastLoginAt: null,
        };
        people.push(user);
        return ok({ user, oneTimePassword: 'Tq4!zR8-vB2#hJ6w' }, 201);
      }),
      mswHttp.get(at('/activity'), () => ok({ items: [], total: 0 })),
    );
    renderPortal('/users');
    const actor = userEvent.setup();
    expect(await screen.findByText('(you)', {}, SLOW)).toBeInTheDocument();
    // Nobody resets or deactivates themselves.
    expect(
      screen.queryByRole('button', { name: 'Actions for Olivia Owner' }),
    ).not.toBeInTheDocument();

    await actor.click(screen.getByRole('button', { name: 'Add a user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a user' });
    await actor.type(within(dialog).getByLabelText(/^Name/), 'Paul Partner');
    await actor.type(within(dialog).getByLabelText(/^Email/), 'paul@medicore.test');
    await actor.click(within(dialog).getByRole('button', { name: 'Add a user' }));

    const shown = await screen.findByRole(
      'dialog',
      { name: 'A one-time password for paul@medicore.test' },
      SLOW,
    );
    expect(within(shown).getByLabelText('One-time password')).toHaveTextContent('Tq4!zR8-vB2#hJ6w');
    expect(await screen.findByText('Paul Partner', {}, SLOW)).toBeInTheDocument();
  });

  it('tells someone whose password is reset to go on using the authenticator they have', async () => {
    signedIn();
    portalBasics();
    const paul: PlatformUserDto = {
      ...OWNER,
      id: 2,
      email: 'paul@medicore.test',
      fullName: 'Paul Partner',
      hasAuthenticator: true,
    };
    server.use(
      mswHttp.get(at('/users'), () => ok([OWNER, paul])),
      mswHttp.post(at('/users/2/reset-password'), () =>
        ok({ user: { ...paul, mustChangePassword: true }, oneTimePassword: 'Sample-only-0000' }),
      ),
    );
    renderPortal('/users');
    const actor = userEvent.setup();
    await actor.click(
      await screen.findByRole('button', { name: 'Actions for Paul Partner' }, SLOW),
    );
    await actor.click(await screen.findByRole('menuitem', { name: 'Reset password' }));
    const question = await screen.findByRole('alertdialog');
    await actor.click(within(question).getByRole('button', { name: 'Reset password' }));
    const shown = await screen.findByRole(
      'dialog',
      { name: 'A one-time password for paul@medicore.test' },
      SLOW,
    );
    expect(shown).toHaveTextContent('use the authenticator they already have');
    expect(shown).not.toHaveTextContent('set up an authenticator');
  });

  it('says nothing about authenticators where the server uses none', async () => {
    signedIn();
    portalBasics();
    const [paul, rita] = [
      { ...OWNER, id: 2, fullName: 'Paul Partner', email: 'paul@medicore.test' },
      { ...OWNER, id: 3, fullName: 'Rita Raza', email: 'rita@medicore.test' },
    ];
    server.use(
      mswHttp.get(at('/users'), () =>
        ok([OWNER, { ...paul, hasAuthenticator: true }, { ...rita, hasAuthenticator: false }]),
      ),
      mswHttp.post(at('/users/2/reset-password'), () =>
        ok({ user: { ...paul, mustChangePassword: true }, oneTimePassword: 'Sample-only-0000' }),
      ),
    );
    const router = renderPortal('/users', false);
    const actor = userEvent.setup();
    await actor.click(
      await screen.findByRole('button', { name: 'Actions for Paul Partner' }, SLOW),
    );
    expect(screen.getByRole('menuitem', { name: 'Deactivate' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/authenticator/i);

    await actor.click(screen.getByRole('menuitem', { name: 'Reset password' }));
    const question = await screen.findByRole('alertdialog');
    await actor.click(within(question).getByRole('button', { name: 'Reset password' }));
    const shown = await screen.findByRole(
      'dialog',
      { name: 'A one-time password for paul@medicore.test' },
      SLOW,
    );
    expect(shown).toHaveTextContent('they choose their own when they sign in.');
    expect(document.body).not.toHaveTextContent(/authenticator/i);
    await actor.click(within(shown).getAllByRole('button', { name: 'Close' }).at(-1)!);

    await router.navigate('/account');
    expect(await screen.findByText('Last sign-in', {}, SLOW)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/authenticator/i);

    server.use(mswHttp.get(at('/activity'), () => ok({ items: [], total: 0 })));
    await router.navigate('/activity');
    await actor.click(await screen.findByRole('combobox', { name: 'Action' }, SLOW));
    expect(await screen.findByRole('option', { name: 'Signed in' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/authenticator/i);
  });

  it('holds someone whose password was set by another on the form that replaces it', async () => {
    signedIn({ mustChangePassword: true });
    const router = renderPortal('/clinics');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(
      await screen.findByRole('heading', { name: 'Choose your own password' }, SLOW),
    ).toBeInTheDocument();
  });

  it('signs out, ending the session on the server too', async () => {
    signedIn();
    portalBasics();
    let loggedOut = false;
    server.use(
      mswHttp.post(at('/auth/logout'), () => {
        loggedOut = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const router = renderPortal('/');
    await screen.findByText('£349.00', {}, SLOW);
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Sign out' })[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'), SLOW);
    expect(loggedOut).toBe(true);
  });
});
