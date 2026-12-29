import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type {
  PaymentClaimDto,
  PlatformSettingsDto,
  PlatformUserDto,
  ReceivingAccountDto,
  SaveReceivingAccountRequest,
} from './types';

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

afterEach(() => {
  setPlatformToken(null);
  vi.unstubAllGlobals();
});

const CLAIM: PaymentClaimDto = {
  id: 21,
  clinicId: 4,
  clinicName: 'City Heart',
  accountId: 1,
  bankName: 'Example Bank',
  planId: 2,
  planName: 'Standard',
  amount: '7500.00',
  paidOn: '2026-10-01',
  months: 1,
  reference: 'FT100',
  note: null,
  claimedBy: 'admin',
  claimedAt: '2026-10-01T09:30:00.000Z',
  status: 'waiting',
  decidedAt: null,
  decidedBy: null,
  decision: null,
};

describe('the bank accounts clinics pay into', () => {
  it('adds an account, which clinics see only once it is shown', async () => {
    signedIn();
    let accounts: ReceivingAccountDto[] = [];
    server.use(
      mswHttp.get(at('/transfers'), () => ok([])),
      mswHttp.get(at('/receiving-accounts'), () => ok(accounts)),
      mswHttp.post(at('/receiving-accounts'), async ({ request }) => {
        const body = (await request.json()) as SaveReceivingAccountRequest;
        const saved: ReceivingAccountDto = {
          ...body,
          id: 1,
          isShown: false,
          hasTransfers: false,
          rowVersion: 'AAAA',
        };
        accounts = [saved];
        return ok(saved, 201);
      }),
      mswHttp.post(at('/receiving-accounts/1/show'), () => {
        accounts = accounts.map((account) => ({ ...account, isShown: true }));
        return ok(accounts[0]);
      }),
    );
    renderPortal('/payments');
    const actor = userEvent.setup();

    expect(
      await screen.findByText(
        'Clinics can pay by transfer once you add an account and show it to them.',
        {},
        SLOW,
      ),
    ).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Add a bank account' }));
    const dialog = await screen.findByRole('dialog');
    await actor.type(within(dialog).getByLabelText(/^Account title/), 'Medzivo');
    await actor.type(within(dialog).getByLabelText(/^Bank/), 'Example Bank');
    await actor.type(within(dialog).getByLabelText(/^Account number/), 'PK00TEST0000000000000001');
    await actor.click(within(dialog).getByRole('button', { name: 'Add a bank account' }));

    expect((await screen.findAllByText('PK00TEST0000000000000001')).length).toBeGreaterThan(0);
    expect(screen.getByText('Hidden')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Show to clinics' }));
    expect(
      await screen.findByText(
        'Clinics see Example Bank on their Subscription page, one account at a time.',
      ),
    ).toBeInTheDocument();
  }, 20_000);

  it('records a transfer only when it is accepted', async () => {
    signedIn();
    let waiting = [CLAIM];
    const accepted: unknown[] = [];
    server.use(
      mswHttp.get(at('/receiving-accounts'), () => ok([])),
      mswHttp.get(at('/transfers'), () => ok(waiting)),
      mswHttp.post(at('/clinics/4/transfers/21/accept'), async ({ request }) => {
        accepted.push(await request.json());
        waiting = [];
        return ok({ ...CLAIM, status: 'accepted' });
      }),
    );
    renderPortal('/payments');
    const actor = userEvent.setup();

    expect(await screen.findByRole('link', { name: 'City Heart' }, SLOW)).toHaveAttribute(
      'href',
      '/clinics/4',
    );
    // The figures and the slip are read side by side before anything is decided.
    await actor.click(screen.getByRole('button', { name: /^Check .* from City Heart$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(accepted).toHaveLength(0);
    await actor.click(within(dialog).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(accepted).toEqual([{ note: null }]));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'City Heart' })).not.toBeInTheDocument(),
    );
  }, 20_000);

  it('says what accepting does, opens the slip full size, and records once however often it is pressed', async () => {
    signedIn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = () => 'blob:slip';
        static override revokeObjectURL = () => undefined;
      },
    );
    let accepted = 0;
    let slipAsked = 0;
    server.use(
      mswHttp.get(at('/receiving-accounts'), () => ok([])),
      mswHttp.get(at('/transfers'), () => ok(accepted ? [] : [CLAIM])),
      mswHttp.get(at('/clinics/4'), () =>
        ok({
          id: 4,
          name: 'City Heart',
          planId: 1,
          planName: 'Starter',
          paidUntil: '2026-10-10',
          trialEndsAt: '2026-08-31',
        }),
      ),
      // The token ran out while the page stood open: the refusal comes as a file too.
      mswHttp.get(at('/clinics/4/transfers/21/slip'), () => {
        slipAsked += 1;
        return slipAsked === 1
          ? HttpResponse.json(
              {
                isSuccess: false,
                statusCode: 401,
                message: 'Please sign in.',
                response: null,
                errors: { code: 'UNAUTHORIZED', fields: null, traceId: null, meta: null },
              },
              { status: 401 },
            )
          : HttpResponse.arrayBuffer(new Uint8Array([1, 2, 3]).buffer, {
              headers: { 'Content-Type': 'image/png' },
            });
      }),
      mswHttp.post(at('/clinics/4/transfers/21/accept'), () => {
        accepted += 1;
        return ok({ ...CLAIM, status: 'accepted' });
      }),
    );
    renderPortal('/payments');
    const actor = userEvent.setup();

    await actor.click(
      await screen.findByRole('button', { name: /^Check .* from City Heart$/ }, SLOW),
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('10/11/2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Now 10/10/2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Standard, from Starter')).toBeInTheDocument();
    expect(await within(dialog).findByRole('link', { name: 'Open full size' })).toHaveAttribute(
      'href',
      'blob:slip',
    );
    expect(slipAsked).toBe(2);

    // Two presses in one breath: the second comes before the button is off.
    const accept = within(dialog).getByRole('button', { name: 'Accept' });
    act(() => {
      accept.click();
      accept.click();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(accepted).toBe(1);
  }, 20_000);
});
