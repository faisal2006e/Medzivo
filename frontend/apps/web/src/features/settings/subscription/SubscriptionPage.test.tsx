import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import type { BankAccountDto, PaymentClaimDto, ClinicSubscriptionDto } from '../types';
import SubscriptionPage from './SubscriptionPage';

const SLOW = { timeout: 10_000 };

function subscription(overrides: Partial<ClinicSubscriptionDto> = {}): ClinicSubscriptionDto {
  const starter = {
    id: 1,
    name: 'Starter',
    monthlyPrice: '2500.00',
    maxBranches: 1,
    maxDoctors: 1,
    maxUsers: 5,
    description: null,
    isCurrent: true,
  };
  const pro = { ...starter, id: 2, name: 'Pro', monthlyPrice: '4500.00', isCurrent: false };
  return {
    currency: 'PKR',
    status: 'trial',
    plan: starter,
    limits: { branches: 1, doctors: 1, users: 5 },
    trialEndsAt: '2026-10-02',
    paidUntil: null,
    readOnlyFrom: null,
    plans: [starter, pro],
    request: null,
    history: [],
    bankTransfer: null,
    transfers: [],
    contact: 'help@medzivo.net',
    ...overrides,
  };
}

const account: BankAccountDto = {
  accountId: 5,
  accountName: 'Medzivo Private Limited',
  bankName: 'Standard Chartered',
  accountNumber: 'PK36SCBL0000001123456702',
  instructions: 'Put your clinic code in the reference.',
};

function renderPage(
  data: ClinicSubscriptionDto,
  calls: { body?: unknown; transfer?: string } = {},
) {
  server.use(
    mswHttp.get(apiPath('/subscription'), () => ok(data)),
    // Read as text: what matters is the multipart the client sent, and jsdom files do not
    // survive the server-side form parser.
    mswHttp.post(apiPath('/subscription/transfer'), async ({ request }) => {
      calls.transfer = await request.text();
      return ok({ id: 21, status: 'waiting' }, 201);
    }),
    mswHttp.post(apiPath('/subscription/request'), async ({ request }) => {
      calls.body = await request.json();
      return ok({ ...data.plans[1], id: 11, status: 'pending' });
    }),
  );
  return renderRoutes([{ path: '/settings/subscription', element: <SubscriptionPage /> }], {
    initialEntries: ['/settings/subscription'],
    auth: fakeAuth(makeUser({ permissions: [P.Settings.View, P.Settings.Update] })),
  });
}

describe('Settings → Subscription', () => {
  it('shows the plan and its dates, and asks Medzivo when there is no bank account to pay into', async () => {
    const calls: { body?: unknown } = {};
    renderPage(subscription(), calls);
    const user = userEvent.setup();

    // "Starter" is both the plan the clinic is on and a plan in the list.
    expect(await screen.findAllByText('Starter', undefined, SLOW)).toHaveLength(2);
    expect(screen.getByText('Trial')).toBeInTheDocument();
    expect(screen.getByText(/^Until /)).toBeInTheDocument();
    expect(screen.getByText(/Ask for the plan you want/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ask for this plan' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(dialog.querySelector('textarea')!, 'We have a second doctor.');
    await user.click(within(dialog).getByRole('button', { name: 'Ask for this plan' }));

    await waitFor(
      () => expect(calls.body).toEqual({ planId: 2, note: 'We have a second doctor.' }),
      SLOW,
    );
  }, 15_000);

  it('shows Medzivo bank account and sends what the clinic says it paid, with the slip', async () => {
    const calls: { transfer?: string } = {};
    renderPage(subscription({ bankTransfer: account }), calls);
    const user = userEvent.setup();

    // Where to send it, ready to copy — and the plans say this is how paying works now.
    expect(
      await screen.findByText('PK36SCBL0000001123456702', undefined, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByText('Standard Chartered')).toBeInTheDocument();
    expect(screen.getByText(/Pay by bank transfer for the plan you want/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'I have paid' }));
    const dialog = await screen.findByRole('dialog');
    await user.upload(
      within(dialog).getByLabelText(/Transfer slip/, { selector: 'input' }),
      new File(['slip'], 'slip.png', { type: 'image/png' }),
    );
    await user.type(within(dialog).getByLabelText(/Bank reference/), 'FT26091812345');
    await user.click(within(dialog).getByRole('button', { name: 'Tell Medzivo' }));

    await waitFor(() => expect(calls.transfer).toBeDefined(), SLOW);
    const sent = calls.transfer!;
    expect(sent).toContain('name="planId"\r\n\r\n1');
    expect(sent).toContain('name="months"\r\n\r\n1');
    expect(sent).toContain('name="amount"\r\n\r\n2500.00');
    expect(sent).toContain('name="reference"\r\n\r\nFT26091812345');
    // The slip rides in the same multipart; jsdom does not carry its name into the body.
    expect(sent).toContain('name="file"');
  }, 15_000);

  it('says a transfer is waiting, and what Medzivo said about the last one', async () => {
    const waiting: PaymentClaimDto = {
      id: 21,
      clinicId: 1,
      clinicName: 'Demo',
      accountId: 5,
      bankName: 'Bank transfer',
      planId: 2,
      planName: 'Pro',
      amount: '4500.00',
      paidOn: '2026-09-18',
      months: 1,
      reference: 'FT26091812345',
      note: null,
      claimedBy: 'admin',
      claimedAt: '2026-09-18T09:30:00.000Z',
      status: 'waiting',
      decidedAt: null,
      decidedBy: null,
      decision: null,
    };
    renderPage(
      subscription({
        bankTransfer: account,
        transfers: [
          waiting,
          {
            ...waiting,
            id: 20,
            status: 'refused',
            decidedAt: '2026-09-17T10:00:00.000Z',
            decidedBy: 'owner@medzivo.net',
            decision: 'Nothing with that reference reached the account.',
          },
        ],
      }),
    );

    expect(
      await screen.findByText(/1 transfer is waiting for Medzivo to check it/, undefined, SLOW),
    ).toBeInTheDocument();
    expect(
      // Its own column, and under the date on a phone.
      screen.getAllByText(/Nothing with that reference reached the account\./)[0],
    ).toBeInTheDocument();
  }, 15_000);

  it('says where a waiting request stands, and what came back from the last one', async () => {
    renderPage(
      subscription({
        request: {
          id: 11,
          clinicId: 1,
          clinicName: 'Demo',
          planId: 2,
          planName: 'Pro',
          monthlyPrice: '4500.00',
          fromPlanName: 'Starter',
          askedBy: 'admin',
          note: null,
          askedAt: '2026-09-18T09:00:00.000Z',
          status: 'pending',
          decidedAt: null,
          decidedBy: null,
          decision: null,
        },
        history: [
          {
            id: 9,
            clinicId: 1,
            clinicName: 'Demo',
            planId: 2,
            planName: 'Pro',
            monthlyPrice: '4500.00',
            fromPlanName: 'Starter',
            askedBy: 'admin',
            note: null,
            askedAt: '2026-08-01T09:00:00.000Z',
            status: 'refused',
            decidedAt: '2026-08-02T09:00:00.000Z',
            decidedBy: 'owner@medzivo.net',
            decision: 'Two months are owed on the current plan.',
          },
        ],
      }),
    );

    expect(
      await screen.findByText('You asked to move to Pro', undefined, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
    expect(screen.getAllByText(/Two months are owed on the current plan\./)[0]).toBeInTheDocument();
  }, 15_000);

  it('says what a read-only clinic has to do, and from when a payment counts', async () => {
    renderPage(
      subscription({
        status: 'readOnly',
        trialEndsAt: null,
        paidUntil: '2026-11-20',
        bankTransfer: account,
      }),
    );

    expect(
      await screen.findByText(
        'This clinic is read-only. It opens again once Medzivo has recorded a payment that reaches today.',
        undefined,
        SLOW,
      ),
    ).toBeInTheDocument();
    // The day after the last one that was paid for.
    expect(screen.getByText(/A payment counts from 21\/11\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/If nothing is paid/)).not.toBeInTheDocument();
  }, 15_000);

  it('says at once that a slip is too big, and goes to what is missing when it is sent', async () => {
    renderPage(subscription({ bankTransfer: account }));
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'I have paid' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Tell Medzivo' }));
    expect(
      await within(dialog).findByText('Attach the slip so Medzivo can find the payment.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /Transfer slip/ })).toHaveFocus(),
    );

    const heavy = new File(['slip'], 'slip.png', { type: 'image/png' });
    Object.defineProperty(heavy, 'size', { value: 6 * 1024 * 1024 });
    await user.upload(within(dialog).getByLabelText(/Transfer slip/, { selector: 'input' }), heavy);
    expect(await within(dialog).findByText('The slip must be under 5 MB.')).toBeInTheDocument();
  }, 15_000);

  it('puts what the server says about a transfer under the field it is about', async () => {
    renderPage(subscription({ bankTransfer: account }));
    server.use(
      mswHttp.post(apiPath('/subscription/transfer'), () =>
        fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
          fields: { reference: ['This reference was sent before.'] },
        }),
      ),
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'I have paid' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    await user.upload(
      within(dialog).getByLabelText(/Transfer slip/, { selector: 'input' }),
      new File(['slip'], 'slip.png', { type: 'image/png' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Tell Medzivo' }));

    await waitFor(
      () =>
        expect(within(dialog).getByLabelText('Bank reference')).toHaveAccessibleDescription(
          'This reference was sent before.',
        ),
      SLOW,
    );
  }, 15_000);
});
