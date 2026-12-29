import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import MailboxSettingsPage from './MailboxSettingsPage';

/** Settings → Email against MSW: what saving and switching off do to the reports a clinic schedules. */

const ON = {
  host: 'smtp.clinic.test',
  port: 587,
  security: 'startTls',
  username: 'reports@clinic.test',
  hasPassword: true,
  fromName: 'Corner Practice',
  fromAddress: 'reports@clinic.test',
  isEnabled: true,
  isComplete: true,
  checkedAt: '2026-12-20T09:12:00Z',
  checkPassed: true,
  checkMessage: 'The server took the message.',
};

function renderMailbox(permissions = [P.Settings.View, P.Settings.Update]) {
  return renderRoutes([{ path: '/settings/mailbox', element: <MailboxSettingsPage /> }], {
    initialEntries: ['/settings/mailbox'],
    auth: fakeAuth(makeUser({ permissions })),
  });
}

describe('settings → email', () => {
  it('says before saving that another server switches sending off, and not for a sender name', async () => {
    const user = userEvent.setup();
    server.use(mswHttp.get(apiPath('/settings/mailbox'), () => ok(ON)));
    renderMailbox();

    await user.type(await screen.findByLabelText('Sender name'), ' Ltd');
    expect(screen.queryByText(/Saving this switches sending off/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Server/), '.uk');
    expect(screen.getByText(/Saving this switches sending off/)).toBeInTheDocument();
    expect(screen.getByText(/The test uses the saved settings/)).toBeInTheDocument();
  });

  it('asks before switching off, and says what is not sent then', async () => {
    const user = userEvent.setup();
    let current = ON;
    server.use(
      mswHttp.get(apiPath('/settings/mailbox'), () => ok(current)),
      mswHttp.post(apiPath('/settings/mailbox/disable'), () => {
        current = { ...ON, isEnabled: false };
        return ok(current);
      }),
    );
    renderMailbox();

    await user.click(await screen.findByRole('button', { name: 'Switch sending off' }));
    const question = await screen.findByRole('alertdialog', { name: 'Switch sending off?' });
    expect(question).toHaveTextContent('one that falls due then is not sent later');
    await user.click(within(question).getByRole('button', { name: 'Switch sending off' }));

    expect(await screen.findByRole('button', { name: 'Switch sending on' })).toBeInTheDocument();
  });

  it('says that a test that failed has switched sending off', async () => {
    const user = userEvent.setup();
    let current = ON;
    const sent: unknown[] = [];
    server.use(
      mswHttp.get(apiPath('/settings/mailbox'), () => ok(current)),
      mswHttp.post(apiPath('/settings/mailbox/test'), async ({ request }) => {
        sent.push(await request.json());
        const message = 'The server refused the password.';
        current = { ...ON, isEnabled: false, checkPassed: false, checkMessage: message };
        return ok({ sent: false, message });
      }),
    );
    renderMailbox();

    expect(await screen.findByText('A test that fails switches sending off.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Send a test to'), 'me@clinic.test');
    await user.click(screen.getByRole('button', { name: 'Send test email' }));

    expect(
      (
        await screen.findAllByText(
          'The test failed, so sending is now off. The server refused the password.',
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(sent).toEqual([{ to: 'me@clinic.test' }]);
    expect(screen.getByRole('button', { name: 'Switch sending on' })).toBeDisabled();
  });

  it('puts the server’s refusals under their fields and keeps what was typed', async () => {
    const user = userEvent.setup();
    server.use(
      mswHttp.get(apiPath('/settings/mailbox'), () => ok(ON)),
      mswHttp.put(apiPath('/settings/mailbox'), () =>
        fail(400, 'VALIDATION_ERROR', 'One or more fields are invalid.', {
          fields: { host: ['This server may not be used.'] },
        }),
      ),
    );
    renderMailbox();

    const host = await screen.findByLabelText(/^Server/);
    await user.type(host, '.uk');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(host).toHaveAccessibleDescription('This server may not be used.'));
    expect(host).toHaveValue('smtp.clinic.test.uk');
  });

  it('is read only without Settings.Update', async () => {
    server.use(mswHttp.get(apiPath('/settings/mailbox'), () => ok(ON)));
    renderMailbox([P.Settings.View]);

    expect(
      await screen.findByText('Your role can see these settings but not change them.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Server/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Send test email' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch sending off' })).not.toBeInTheDocument();
  });
});
