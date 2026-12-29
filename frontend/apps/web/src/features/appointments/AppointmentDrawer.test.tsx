import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { AppointmentDto } from '@/types/api';
import { P } from '@/types/permissions';
import { AppointmentDrawer } from './AppointmentDrawer';

const APPOINTMENT: AppointmentDto = {
  id: 6,
  number: 'APT-000006',
  patientId: 9,
  patientName: 'Hassan Raza',
  patientCode: 'MR-000009',
  doctorId: 2,
  doctorName: 'Dr. Hamid Javed',
  branchId: 1,
  branchName: 'Main branch',
  startsAt: '2026-12-29T09:15:00Z',
  endsAt: '2026-12-29T09:30:00Z',
  reason: 'Back pain',
  status: 'scheduled',
  checkedInAt: null,
  cancelReason: null,
  encounterId: null,
};

function show(permissions: string[], appointment: Partial<AppointmentDto> = {}) {
  const onChanged = vi.fn<() => void>();
  server.use(
    http.get(apiPath('/appointments/6'), () => ok({ ...APPOINTMENT, ...appointment })),
    http.get(apiPath('/patients/9'), () => ok({ id: 9, code: 'MR-000009', gender: 'male', phone: '+92 321 5550015' })),
    http.get(apiPath('/patients/9/allergies'), () => ok([])),
  );
  const { unmount } = renderRoutes([{ path: '/', element: <AppointmentDrawer id={6} onClose={() => undefined} onChanged={onChanged} /> }], {
    auth: fakeAuth(makeUser({ permissions })),
  });
  return { onChanged, unmount };
}

describe('an appointment', () => {
  it('checks a patient in, with the rare endings in the menu', async () => {
    const user = userEvent.setup();
    const checkedIn = vi.fn<() => void>();
    server.use(
      http.post(apiPath('/appointments/6/check-in'), () => {
        checkedIn();
        return ok({ ...APPOINTMENT, status: 'checkedIn' });
      }),
    );
    const { onChanged } = show([P.Appointment.View, P.Appointment.Manage, P.Patient.View]);

    const drawer = await screen.findByRole('dialog', { name: 'Hassan Raza' });
    // What the desk calls when somebody is late, tapped as it stands.
    expect(await within(drawer).findByRole('link', { name: '+92 321 5550015' })).toHaveAttribute('href', 'tel:+923215550015');
    expect(within(drawer).getByRole('link', { name: 'Open the record: Hassan Raza' })).toHaveAttribute('href', '/patients/9');
    expect(within(drawer).queryByRole('button', { name: 'Start a consultation' })).not.toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: /^More for the appointment/ }));
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual([
      'Reschedule',
      'Did not come',
      'Cancel appointment',
    ]);
    await user.keyboard('{Escape}');

    await user.click(within(drawer).getByRole('button', { name: 'Has arrived' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(checkedIn).toHaveBeenCalledTimes(1);
  });

  it('keeps the consultation in the menu until the patient has arrived, then offers it first', async () => {
    const user = userEvent.setup();
    const all = [P.Appointment.View, P.Appointment.Manage, P.Patient.View, P.Encounter.Write];
    const first = show(all);
    expect(await screen.findByRole('button', { name: 'Has arrived' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^More for the appointment/ }));
    expect(screen.getByRole('menuitem', { name: 'Start a consultation' })).toBeInTheDocument();
    first.unmount();

    show(all, { status: 'checkedIn' });
    expect(await screen.findByRole('button', { name: 'Start a consultation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Has arrived' })).not.toBeInTheDocument();
  });

  it('asks before cancelling, with a way out that is not called Cancel, and says when no number is known', async () => {
    const user = userEvent.setup();
    show([P.Appointment.View, P.Appointment.Manage, P.Patient.View]);
    server.use(http.get(apiPath('/patients/9'), () => ok({ id: 9, code: 'MR-000009', gender: 'male', phone: null })));
    expect(await screen.findByText('No phone recorded')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^More for the appointment/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel appointment' }));
    const question = await screen.findByRole('alertdialog', { name: 'Cancel this appointment?' });
    expect(within(question).getByText(/^Hassan Raza, /)).toBeInTheDocument();
    await user.click(within(question).getByRole('button', { name: 'Keep appointment' }));
    expect(screen.queryByRole('alertdialog', { name: 'Cancel this appointment?' })).not.toBeInTheDocument();
  });

  it('says the one thing left outright, instead of in a menu', async () => {
    show([P.Appointment.View, P.Appointment.Manage, P.Patient.View], { status: 'checkedIn' });
    expect(await screen.findByRole('button', { name: 'Cancel appointment' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^More for the appointment/ })).not.toBeInTheDocument();
  });

  it('offers nothing to somebody who may only look', async () => {
    show([P.Appointment.View, P.Patient.View]);
    expect(await screen.findByText('Back pain')).toBeInTheDocument();
    for (const name of ['Has arrived', 'Reschedule', 'Cancel appointment', 'Start a consultation'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});
