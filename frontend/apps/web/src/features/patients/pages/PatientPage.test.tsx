import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { makePatient } from '../fixtures';
import PatientPage from './PatientPage';

const page = <T,>(data: T[]) => ({ data, totalRecords: data.length, recordsFiltered: data.length, currentPage: 1, pageSize: 100 });
const visit = (id: number, startsAt: string, status: string) => ({ id, startsAt, status, doctorName: 'Dr. Sara Khan', reason: null });

function show(permissions: string[], at = '/patients/7') {
  renderRoutes([{ path: '/patients/:id', element: <PatientPage /> }], {
    initialEntries: [at],
    auth: fakeAuth(makeUser({ permissions })),
  });
}

describe('a patient’s page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00Z') });
    server.use(
      http.get(apiPath('/patients/7'), () => ok(makePatient())),
      http.get(apiPath('/patients/7/allergies'), () => ok([])),
      // Newest first, as it is asked for.
      http.get(apiPath('/appointments'), () =>
        ok(
          page([
            visit(4, '2027-02-01T09:00:00Z', 'scheduled'),
            visit(3, '2027-01-04T09:00:00Z', 'scheduled'),
            visit(2, '2026-12-20T09:00:00Z', 'noShow'),
            visit(1, '2026-12-10T09:00:00Z', 'completed'),
          ]),
        ),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the front desk the booking first, and the next appointment and last visit in a line each', async () => {
    const user = userEvent.setup();
    show([P.Patient.View, P.Patient.Update, P.Appointment.View, P.Appointment.Manage]);
    expect(await screen.findByRole('heading', { level: 1, name: /Amna Bibi/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Book an appointment' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Start a consultation' })).not.toBeInTheDocument();
    // The earliest of those to come, not the first of the list; and the last that really happened.
    expect(await screen.findByRole('button', { name: /04\/01\/2027/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /10\/12\/2026/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /01\/02\/2027|20\/12\/2026/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('Follow-up')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Book an appointment' }));
    expect(await screen.findByRole('dialog', { name: 'Book an appointment' })).toHaveTextContent('Amna Bibi · MR-000007');
  });

  it('keeps the booking for somebody whose first button starts a consultation', async () => {
    const user = userEvent.setup();
    show([P.Patient.View, P.Appointment.View, P.Appointment.Manage, P.Encounter.Write]);
    expect(await screen.findByRole('button', { name: 'Start a consultation' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Book an appointment' }));
    expect(await screen.findByRole('dialog', { name: 'Book an appointment' })).toBeInTheDocument();
  });

  it('shows a doctor what is ahead, then every visit in one list with the way to all of them', async () => {
    server.use(
      http.get(apiPath('/follow-ups'), () =>
        ok(
          // Latest due first, as it is asked for.
          page([
            { id: 12, dueOn: '2027-01-20', status: 'planned', doctorName: 'Dr. Sara Khan' },
            { id: 11, dueOn: '2026-12-22', status: 'planned', doctorName: 'Dr. Sara Khan' },
            { id: 10, dueOn: '2026-11-01', status: 'completed', doctorName: 'Dr. Sara Khan' },
          ]),
        ),
      ),
      http.get(apiPath('/encounters'), () =>
        ok(
          page([
            {
              id: 5,
              number: 'ENC-000005',
              visitDate: '2026-12-10',
              status: 'signed',
              chiefComplaint: 'Fever and cough',
              primaryDiagnosis: 'Typhoid fever',
              doctorName: 'Dr. Sara Khan',
            },
          ]),
        ),
      ),
    );
    show(
      [P.Patient.View, P.Clinical.View, P.Clinical.FollowUp, P.Appointment.View, P.Appointment.Manage, P.Encounter.Write],
      '/patients/7?tab=visits',
    );
    expect(await screen.findByRole('button', { name: 'Due 22/12/2026' })).toBeInTheDocument();
    expect(screen.getByText('Overdue by 6 days')).toBeInTheDocument();
    expect(screen.getByText('and 1 more')).toBeInTheDocument();
    const visits = await screen.findByRole('table', { name: 'Consultations' });
    expect(within(visits).getByRole('link', { name: '10/12/2026' })).toHaveAttribute('href', '/consultations/5');
    expect(screen.getByRole('link', { name: 'All consultations' })).toHaveAttribute('href', '/consultations?patientId=7');
    expect(screen.getByRole('link', { name: 'All follow-ups' })).toHaveAttribute('href', '/follow-ups?patientId=7');
    expect(screen.getByRole('link', { name: 'All appointments' })).toHaveAttribute('href', '/appointments?patientId=7');
    expect(screen.getByRole('button', { name: 'Plan a follow-up' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book an appointment' })).toBeInTheDocument();
  });
});
