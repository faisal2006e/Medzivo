import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import type { SupportSessionDto } from '../types';
import SupportAccessPage from './SupportAccessPage';

const SLOW = { timeout: 10_000 };

function visit(overrides: Partial<SupportSessionDto> = {}): SupportSessionDto {
  return {
    id: 7,
    staffName: 'Olivia Owner',
    staffEmail: 'owner@medicore.test',
    reason: 'Receipts print twice on till 2',
    status: 'active',
    createdAt: '2026-09-16T10:00:00.000Z',
    codeExpiresAt: '2026-09-16T10:02:00.000Z',
    enteredAt: '2026-09-16T10:00:40.000Z',
    endsAt: '2026-09-16T11:00:00.000Z',
    endedAt: null,
    endedBy: null,
    ...overrides,
  };
}

function renderVisits(permissions: string[], ended: number[] = []) {
  let visits = [
    visit(),
    visit({
      id: 6,
      staffName: 'Sam Support',
      staffEmail: 'sam@medicore.test',
      reason: 'Stock count looked wrong after the delivery',
      status: 'ended',
      endedAt: '2026-09-15T09:30:00.000Z',
      endedBy: 'admin',
    }),
  ];
  server.use(
    mswHttp.get(apiPath('/support-sessions'), () => ok(visits)),
    mswHttp.post(apiPath('/support-sessions/7/end'), () => {
      ended.push(7);
      const done = visit({
        status: 'ended',
        endedAt: '2026-09-16T10:20:00.000Z',
        endedBy: 'admin',
      });
      visits = [done, ...visits.slice(1)];
      return ok(done);
    }),
  );
  return renderRoutes([{ path: '/settings/support', element: <SupportAccessPage /> }], {
    initialEntries: ['/settings/support'],
    auth: fakeAuth(makeUser({ permissions })),
  });
}

describe('Settings → Medzivo Support', () => {
  it('lists every visit — who, why, and whether they are in the clinic now — and ends one at once', async () => {
    const ended: number[] = [];
    renderVisits([P.Settings.View, P.Settings.Update], ended);

    const olivia = (await screen.findByText('Olivia Owner', {}, SLOW)).closest('tr')!;
    expect(within(olivia).getByText('owner@medicore.test')).toBeInTheDocument();
    expect(within(olivia).getAllByText('Receipts print twice on till 2')[0]).toBeInTheDocument();
    expect(within(olivia).getAllByText('Signed in now')[0]).toBeInTheDocument();
    const sam = screen.getByText('Sam Support').closest('tr')!;
    expect(within(sam).getAllByText('Ended')[0]).toBeInTheDocument();
    expect(within(sam).getAllByText(/by admin$/)[0]).toBeInTheDocument();
    expect(within(sam).queryByRole('button', { name: 'End now' })).not.toBeInTheDocument();

    const actor = userEvent.setup();
    await actor.click(within(olivia).getByRole('button', { name: 'End now' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'End the visit by Olivia Owner?',
    });
    await actor.click(within(confirm).getByRole('button', { name: 'End now' }));

    await waitFor(() => expect(ended).toEqual([7]));
    expect(
      (await screen.findAllByText('The visit by Olivia Owner is over.')).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        within(screen.getByText('Olivia Owner').closest('tr')!).getAllByText('Ended')[0],
      ).toBeInTheDocument(),
    );
  });

  it('says that a visit ran its full hour, and gives no end to one that never began', async () => {
    server.use(
      mswHttp.get(apiPath('/support-sessions'), () =>
        ok([
          visit({ status: 'ended', endedAt: '2026-09-16T11:00:00.000Z', endedBy: 'time' }),
          visit({
            id: 6,
            staffName: 'Sam Support',
            status: 'ended',
            enteredAt: null,
            endedAt: '2026-09-16T11:00:00.000Z',
            endedBy: 'time',
          }),
        ]),
      ),
    );
    renderRoutes([{ path: '/settings/support', element: <SupportAccessPage /> }], {
      initialEntries: ['/settings/support'],
      auth: fakeAuth(makeUser({ permissions: [P.Settings.View] })),
    });

    const olivia = (await screen.findByText('Olivia Owner', {}, SLOW)).closest('tr')!;
    expect(within(olivia).getAllByText(/after its full hour$/)[0]).toBeInTheDocument();
    const sam = screen.getByText('Sam Support').closest('tr')!;
    expect(within(sam).getAllByText('Never signed in')[0]).toBeInTheDocument();
    expect(within(sam).queryByText(/by time|full hour|Ended \d/)).not.toBeInTheDocument();
  });

  it('shows the visits without End to someone who may only read settings', async () => {
    renderVisits([P.Settings.View]);

    expect(await screen.findByText('Olivia Owner', {}, SLOW)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End now' })).not.toBeInTheDocument();
  });
});
