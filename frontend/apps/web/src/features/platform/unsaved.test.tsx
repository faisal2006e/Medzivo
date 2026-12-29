import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { HostContext } from '@/app/host';
import { ToastProvider } from '@/components/ui/toast';
import { createTestQueryClient } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { platformKeys, setPlatformToken } from './api';
import { platformRoutes, SessionGate } from './PlatformApp';
import { PlatformAuthProvider } from './PlatformAuth';
import type { EmailSettingsDto, PlanDto, PlatformSettingsDto, PlatformUserDto } from './types';

const SLOW = { timeout: 10_000 };
const at = (path: string) => apiPath(`/platform${path}`);
const save = () => screen.getByRole('button', { name: 'Save changes' });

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

const PLAN: PlanDto = {
  id: 1,
  name: 'Starter',
  monthlyPrice: '3000',
  maxBranches: 1,
  maxDoctors: 1,
  maxUsers: 3,
  description: null,
  isActive: true,
  clinicCount: 0,
  rowVersion: 'AAAA',
};

const MAILBOX: EmailSettingsDto = {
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
  rowVersion: 'AAAA',
};

function renderPortal(path: string) {
  server.use(
    mswHttp.post(at('/auth/refresh'), () =>
      ok({ accessToken: 'portal-token', expiresAt: '2026-10-01T18:00:00.000Z', user: OWNER }),
    ),
    mswHttp.post(at('/auth/logout'), () => ok(null)),
    mswHttp.get(at('/plans'), () => ok([])),
    mswHttp.get(at('/sign-ups'), () => ok([])),
  );
  const router = createMemoryRouter(platformRoutes, { initialEntries: [path] });
  const queryClient = createTestQueryClient();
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
      <QueryClientProvider client={queryClient}>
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
  return { router, queryClient };
}

afterEach(() => setPlatformToken(null));

describe('what is typed in the portal and not saved yet', () => {
  it('is said beside Save, and leaving asks first; saving lets go', async () => {
    let settings = SETTINGS;
    server.use(
      mswHttp.get(at('/settings'), () => ok(settings)),
      mswHttp.put(at('/settings'), async ({ request }) => {
        settings = (await request.json()) as PlatformSettingsDto;
        return ok(settings);
      }),
    );
    const { router } = renderPortal('/settings');
    const actor = userEvent.setup();

    const contact = await screen.findByLabelText(/^Contact shown/, {}, SLOW);
    expect(save()).toBeDisabled();
    await actor.type(contact, ' or 0300 1');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
    expect(save()).toBeEnabled();

    await actor.click(screen.getByRole('link', { name: 'Plans' }));
    let question = await screen.findByRole('alertdialog', { name: 'Discard what you typed?' });
    await actor.click(within(question).getByRole('button', { name: 'Keep editing' }));
    expect(router.state.location.pathname).toBe('/settings');
    expect(contact).toHaveValue('support@medzivo.test or 0300 1');

    await actor.click(save());
    await waitFor(() => expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument());
    expect(settings.closedClinicContact).toBe('support@medzivo.test or 0300 1');
    expect(save()).toBeDisabled();

    await actor.type(contact, '2');
    await actor.click(screen.getByRole('link', { name: 'Plans' }));
    question = await screen.findByRole('alertdialog', { name: 'Discard what you typed?' });
    await actor.click(within(question).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/plans'));
  }, 20_000);

  it('never holds up signing out', async () => {
    server.use(mswHttp.get(at('/settings'), () => ok(SETTINGS)));
    const { router } = renderPortal('/settings');
    const actor = userEvent.setup();

    await actor.type(await screen.findByLabelText(/^Contact shown/, {}, SLOW), 'x');
    await actor.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  }, 20_000);

  it('stays in the mailbox through a test, and a clash offers the latest instead of saving over it', async () => {
    let mailbox = MAILBOX;
    server.use(
      mswHttp.get(at('/settings'), () => ok(SETTINGS)),
      mswHttp.get(at('/email'), () => ok(mailbox)),
      mswHttp.post(at('/email/test'), () => {
        mailbox = { ...mailbox, checkPassed: true, checkMessage: 'Sent.', rowVersion: 'AAAB' };
        return ok({ ok: true, message: 'Sent.', settings: mailbox });
      }),
      mswHttp.put(at('/email'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'Someone else changed it.'),
      ),
    );
    renderPortal('/email');
    const actor = userEvent.setup();

    // The title and its badge are two words to whoever hears them.
    expect(await screen.findByRole('heading', { name: 'Email Off' }, SLOW)).toBeInTheDocument();
    const sender = await screen.findByLabelText(/^Sender name/);
    await actor.type(sender, ' UK');
    await actor.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(await screen.findByText('Sent.')).toBeInTheDocument();
    expect(sender).toHaveValue('Medzivo UK');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();

    mailbox = { ...mailbox, fromName: 'Medzivo Karachi', rowVersion: 'AAAC' };
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Somebody else changed this meanwhile')).toBeInTheDocument();
    expect(sender).toHaveValue('Medzivo UK');
    await actor.click(screen.getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(sender).toHaveValue('Medzivo Karachi'));
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  }, 20_000);

  it('keeps the address typed for the test when the mailbox is saved', async () => {
    let mailbox = MAILBOX;
    const asked: unknown[] = [];
    server.use(
      mswHttp.get(at('/settings'), () => ok(SETTINGS)),
      mswHttp.get(at('/email'), () => ok(mailbox)),
      mswHttp.put(at('/email'), async ({ request }) => {
        const { fromName } = (await request.json()) as EmailSettingsDto;
        mailbox = { ...mailbox, fromName, rowVersion: 'AAAB' };
        return ok(mailbox);
      }),
      mswHttp.post(at('/email/test'), async ({ request }) => {
        asked.push(await request.json());
        return ok({ ok: true, message: 'Sent.', settings: mailbox });
      }),
    );
    renderPortal('/email');
    const actor = userEvent.setup();

    const sender = await screen.findByLabelText(/^Sender name/, {}, SLOW);
    const testTo = screen.getByLabelText(/test/i, { selector: 'input' });
    await actor.clear(testTo);
    await actor.type(testTo, 'me@elsewhere.test');
    await actor.type(sender, ' UK');
    await actor.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled(),
    );
    expect(testTo).toHaveValue('me@elsewhere.test');
    await actor.click(screen.getByRole('button', { name: 'Send test email' }));
    await waitFor(() => expect(asked).toEqual([{ to: 'me@elsewhere.test' }]));
  }, 20_000);

  it('does not save over a colleague whose change was read while somebody typed', async () => {
    let mailbox = MAILBOX;
    server.use(
      mswHttp.get(at('/settings'), () => ok(SETTINGS)),
      mswHttp.get(at('/email'), () => ok(mailbox)),
      mswHttp.put(at('/email'), async ({ request }) => {
        const { rowVersion } = (await request.json()) as EmailSettingsDto;
        return rowVersion === mailbox.rowVersion
          ? ok(mailbox)
          : fail(409, 'CONCURRENCY_CONFLICT', 'Someone else changed it.');
      }),
    );
    const { queryClient } = renderPortal('/email');
    const actor = userEvent.setup();

    const sender = await screen.findByLabelText(/^Sender name/, {}, SLOW);
    await actor.type(sender, ' UK');
    mailbox = { ...mailbox, fromName: 'Medzivo Karachi', rowVersion: 'AAAC' };
    await act(() => queryClient.refetchQueries({ queryKey: platformKeys.email() }));
    expect(sender).toHaveValue('Medzivo UK');
    await actor.click(save());
    expect(await screen.findByText('Somebody else changed this meanwhile')).toBeInTheDocument();
    expect(sender).toHaveValue('Medzivo UK');
  }, 20_000);

  it('stays when the page is read again and the server does not answer', async () => {
    let down = false;
    server.use(
      mswHttp.get(at('/settings'), () =>
        down ? fail(403, 'FORBIDDEN', 'Not now.') : ok(SETTINGS),
      ),
    );
    const { queryClient } = renderPortal('/settings');
    const actor = userEvent.setup();

    const contact = await screen.findByLabelText(/^Contact shown/, {}, SLOW);
    await actor.type(contact, ' or 0300 1');
    down = true;
    await act(() => queryClient.refetchQueries({ queryKey: platformKeys.settings() }));
    expect(queryClient.getQueryState(platformKeys.settings())?.status).toBe('error');
    expect(contact).toBeInTheDocument();
    expect(contact).toHaveValue('support@medzivo.test or 0300 1');
  }, 20_000);
});

describe('a new clinic', () => {
  it('offers to load the plans again when they could not be read', async () => {
    let down = true;
    renderPortal('/clinics/new');
    server.use(
      mswHttp.get(at('/settings'), () => ok(SETTINGS)),
      mswHttp.get(at('/plans'), () => (down ? fail(403, 'FORBIDDEN', 'Not now.') : ok([PLAN]))),
    );
    const actor = userEvent.setup();

    const notice = await screen.findByText(
      'The plans could not be loaded, so none can be chosen.',
      {},
      SLOW,
    );
    down = false;
    await actor.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(notice).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: /^Plan/ })).toHaveTextContent('Starter');
  }, 20_000);

  it('says what is lost when the page is left while the clinic is being created', async () => {
    renderPortal('/clinics/new');
    server.use(
      mswHttp.get(at('/settings'), () => ok(SETTINGS)),
      mswHttp.get(at('/plans'), () => ok([PLAN])),
      mswHttp.get(at('/clinics/check-code'), () => ok({ available: true, reason: null })),
      mswHttp.post(at('/clinics'), () => new Promise<never>(() => undefined)),
    );
    const actor = userEvent.setup();

    await actor.type(await screen.findByLabelText(/^Clinic name/, {}, SLOW), 'Rahat Clinic');
    await waitFor(() => expect(screen.getByLabelText(/^Trial days/)).toHaveValue('14'));
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /^Plan/ })).toHaveTextContent('Starter'),
    );
    await actor.click(screen.getByRole('button', { name: 'Create clinic' }));
    expect(await screen.findByText(/^Creating the clinic/)).toBeInTheDocument();
    await actor.click(screen.getByRole('link', { name: 'Plans' }));
    const question = await screen.findByRole('alertdialog', {
      name: 'Leave while the clinic is being created?',
    });
    expect(question).toHaveTextContent('you will not see its one-time password');
    await actor.click(within(question).getByRole('button', { name: 'Stay' }));
    expect(screen.getByRole('heading', { name: 'Add a clinic' })).toBeInTheDocument();
  }, 20_000);
});

describe('a clinic that cannot be read', () => {
  it('still says where one is, and leads back to the clinics', async () => {
    server.use(mswHttp.get(at('/clinics/4'), () => fail(403, 'FORBIDDEN', 'Not now.')));
    renderPortal('/clinics/4');
    expect(
      await screen.findByRole('heading', { name: 'Clinic', level: 1 }, SLOW),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Clinics' })).toHaveAttribute(
      'href',
      '/clinics',
    );
  }, 20_000);
});
