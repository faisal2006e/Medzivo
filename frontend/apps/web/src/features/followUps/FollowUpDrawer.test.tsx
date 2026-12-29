import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { lookupHandler } from '@/test/lookups';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { FollowUpDto } from '@/types/api';
import { P } from '@/types/permissions';
import { daysOverdue } from './due';
import { FollowUpDrawer } from './FollowUpDrawer';

const PLAN: FollowUpDto = {
  id: 3,
  patientId: 9,
  patientName: 'Hassan Raza',
  doctorId: 2,
  doctorName: 'Dr. Hamid Javed',
  branchId: 1,
  encounterId: null,
  appointmentId: null,
  dueOn: '2026-12-22',
  goals: 'Back pain gone',
  instructions: null,
  status: 'planned',
  outcome: null,
};

const DESK = [P.Clinical.View, P.Clinical.FollowUp, P.Appointment.View, P.Appointment.Manage, P.Patient.View];

function show(permissions: string[], plan: Partial<FollowUpDto> = {}) {
  server.use(
    http.get(apiPath('/follow-ups/3'), () => ok({ ...PLAN, ...plan })),
    http.get(apiPath('/patients/9'), () => ok({ id: 9, code: 'MR-000009', gender: 'male', phone: '+92 321 5550015' })),
    http.get(apiPath('/patients/9/allergies'), () => ok([])),
  );
  renderRoutes([{ path: '/', element: <FollowUpDrawer id={3} onClose={() => undefined} /> }], {
    auth: fakeAuth(makeUser({ permissions })),
  });
}

describe('how late a follow-up is', () => {
  it('counts calendar days, and only while it is still to happen', () => {
    expect(daysOverdue({ status: 'planned', dueOn: '2026-12-22' }, '2026-12-28')).toBe(6);
    expect(daysOverdue({ status: 'booked', dueOn: '2026-12-28' }, '2026-12-28')).toBe(0);
    expect(daysOverdue({ status: 'planned', dueOn: '2027-01-04' }, '2026-12-28')).toBe(0);
    expect(daysOverdue({ status: 'completed', dueOn: '2026-12-01' }, '2026-12-28')).toBe(0);
  });
});

describe('a follow-up', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is named after its patient, says how late it is and offers the booking first', async () => {
    const user = userEvent.setup();
    show(DESK);
    const drawer = await screen.findByRole('dialog', { name: 'Hassan Raza' });
    expect(within(drawer).getByText('Overdue by 6 days')).toBeInTheDocument();
    expect(await within(drawer).findByRole('link', { name: '+92 321 5550015' })).toHaveAttribute('href', 'tel:+923215550015');
    expect(within(drawer).getByRole('button', { name: 'Book an appointment' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Mark as done' })).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: /^More for/ }));
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Edit', 'Print', 'Cancel follow-up']);
  });

  it('books a late one from today, not on the day that is over', async () => {
    const user = userEvent.setup();
    server.use(lookupHandler('/doctors/lookup', [{ value: '2', label: 'Dr. Sara Khan', badge: null, hint: null, disabled: false }]));
    show(DESK);
    await user.click(await screen.findByRole('button', { name: 'Book an appointment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book an appointment' });
    expect(within(dialog).getByRole('textbox', { name: /^Date/ })).toHaveValue('28/12/2026');
  });

  it('closes it as cancelled, with a way out that keeps it', async () => {
    const user = userEvent.setup();
    const sent = vi.fn<(body: unknown) => void>();
    server.use(
      http.post(apiPath('/follow-ups/3/close'), async ({ request }) => {
        sent(await request.json());
        return ok({ ...PLAN, status: 'cancelled' });
      }),
    );
    show(DESK);
    await user.click(await screen.findByRole('button', { name: /^More for/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel follow-up' }));
    const question = await screen.findByRole('dialog', { name: 'Cancel follow-up' });
    expect(within(question).getByRole('button', { name: 'Keep follow-up' })).toBeInTheDocument();
    await user.click(within(question).getByRole('button', { name: 'Cancel follow-up' }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith({ completed: false, outcome: null }));
  });

  it('only prints for somebody who may only look, and once it is over', async () => {
    show([P.Clinical.View, P.Patient.View], { status: 'completed' });
    const drawer = await screen.findByRole('dialog', { name: 'Hassan Raza' });
    expect(within(drawer).getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(within(drawer).queryByText(/Overdue/)).not.toBeInTheDocument();
    for (const name of ['Mark as done', 'Book an appointment'])
      expect(within(drawer).queryByRole('button', { name })).not.toBeInTheDocument();
  });
});
