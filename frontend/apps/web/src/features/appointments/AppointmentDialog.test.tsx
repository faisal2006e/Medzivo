import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { lookupHandler } from '@/test/lookups';
import { fakeAuth, renderWithProviders } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { AppointmentDialog } from './AppointmentDialog';

const DOCTORS = [{ value: '2', label: 'Dr. Sara Khan', badge: null, hint: null, disabled: false }];

describe('booking an appointment', () => {
  it('says the doctor’s own usual length and sends none when it is left empty', async () => {
    const user = userEvent.setup();
    const sent = vi.fn<(body: unknown) => void>();
    server.use(
      lookupHandler('/doctors/lookup', DOCTORS),
      http.get(apiPath('/doctors/mine'), () => ok({ id: 2, displayName: 'Dr. Sara Khan', visitMinutes: 20, signatureUrl: null })),
      http.get(apiPath('/patients/9'), () => ok({ id: 9, code: 'MR-000009', fullName: 'Hassan Raza' })),
      http.post(apiPath('/appointments'), async ({ request }) => {
        sent(await request.json());
        return ok({ id: 1, patientName: 'Hassan Raza', startsAt: '2027-01-04T09:30:00Z' });
      }),
    );
    const onClose = vi.fn<() => void>();
    renderWithProviders(<AppointmentDialog seed={{ patientId: 9, date: '2027-01-04' }} onClose={onClose} />, {
      auth: fakeAuth(makeUser({ permissions: [P.Appointment.Manage, P.Patient.View], doctor: { id: 2, name: 'Dr. Sara Khan' } })),
    });
    expect(await screen.findByText('Hassan Raza · MR-000009')).toBeInTheDocument();
    expect(await screen.findByText('Empty means the usual 20 minutes.')).toBeInTheDocument();
    const time = screen.getByRole('combobox', { name: /^Time/ });
    expect(time).not.toHaveAttribute('type', 'time');
    await user.type(time, '9:30');
    await user.click(screen.getByRole('button', { name: 'Book an appointment' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toHaveBeenCalledWith({
      patientId: 9,
      doctorId: 2,
      branchId: 1,
      startsAt: expect.stringMatching(/^2027-01-04T09:30/) as string,
      minutes: null,
      reason: null,
      followUpId: null,
    });
  });

  it('says a slot that is taken under the time, and keeps what was filled in', async () => {
    const user = userEvent.setup();
    const taken = 'The doctor already has an appointment at this time.';
    server.use(
      lookupHandler('/doctors/lookup', DOCTORS),
      http.get(apiPath('/doctors/mine'), () => ok({ id: 2, displayName: 'Dr. Sara Khan', visitMinutes: 20, signatureUrl: null })),
      http.get(apiPath('/patients/9'), () => ok({ id: 9, code: 'MR-000009', fullName: 'Hassan Raza' })),
      http.post(apiPath('/appointments'), () => fail(409, 'INVALID_STATE', taken, { fields: { startsAt: [taken] } })),
    );
    const onClose = vi.fn<() => void>();
    renderWithProviders(<AppointmentDialog seed={{ patientId: 9, date: '2027-01-04' }} onClose={onClose} />, {
      auth: fakeAuth(makeUser({ permissions: [P.Appointment.Manage, P.Patient.View], doctor: { id: 2, name: 'Dr. Sara Khan' } })),
    });
    const time = await screen.findByRole('combobox', { name: /^Time/ });
    await user.type(time, '9:30');
    await user.click(screen.getByRole('button', { name: 'Book an appointment' }));
    await waitFor(() => expect(time).toHaveAccessibleDescription(taken));
    expect(time).toHaveFocus();
    expect(time).toHaveDisplayValue(/9:30/);
    expect(onClose).not.toHaveBeenCalled();
  });
});
