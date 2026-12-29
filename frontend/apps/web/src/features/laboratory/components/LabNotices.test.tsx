import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import type { LabNoticeDto } from '@/types/api';
import { P } from '@/types/permissions';
import { LabNotices } from './LabNotices';

const PATH = apiPath('/lab-orders/notices');
const notice = (id: number, patientName: string, over: Partial<LabNoticeDto> = {}): LabNoticeDto => ({
  id,
  number: `LAB-00000${id}`,
  patientId: id,
  patientName,
  verifiedAt: '2026-12-28T10:00:00Z',
  hasFlags: false,
  isUrgent: false,
  ...over,
});
const show = () =>
  renderRoutes([{ path: '/', element: <LabNotices /> }], {
    auth: fakeAuth(makeUser({ permissions: [P.Lab.View], doctor: { id: 2, name: 'Dr. Sara Khan' } })),
  });

describe('the bell of new results', () => {
  it('puts the urgent ones first, then those out of range', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(PATH, () =>
        ok([notice(1, 'Ayesha Malik'), notice(2, 'Bilal Ahmed', { hasFlags: true }), notice(3, 'Muhammad Usman', { isUrgent: true })]),
      ),
    );
    show();
    await user.click(await screen.findByRole('button', { name: '3 new laboratory results' }));
    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Muhammad Usman'),
      expect.stringContaining('Bilal Ahmed'),
      expect.stringContaining('Ayesha Malik'),
    ]);
    expect(rows[0]).toHaveTextContent('Urgent');
    expect(rows[1]).toHaveTextContent('Out of range');
  });

  it('says that it could not ask, never that there is nothing', async () => {
    const user = userEvent.setup();
    server.use(http.get(PATH, () => fail(500, 'SERVER_ERROR', 'Broken')));
    show();
    await user.click(await screen.findByRole('button', { name: 'New laboratory results could not be read' }));
    expect(screen.getByRole('alert')).toHaveTextContent('There may be some.');
    expect(screen.queryByText(/No new results/)).not.toBeInTheDocument();
    server.use(http.get(PATH, () => ok([])));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No new results/)).toBeInTheDocument();
  });
});
