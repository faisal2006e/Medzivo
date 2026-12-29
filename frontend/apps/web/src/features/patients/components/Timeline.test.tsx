import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { TimelineItemDto } from '@/types/api';
import { Timeline } from './Timeline';

function item(overrides: Partial<TimelineItemDto>): TimelineItemDto {
  return {
    kind: 'encounter',
    id: 1,
    at: '2026-12-28T10:00:00Z',
    title: 'Fever and cough',
    detail: null,
    status: null,
    doctorName: 'Dr. Sara Khan',
    branchName: 'Main branch',
    ...overrides,
  };
}

const show = () => renderRoutes([{ path: '/', element: <Timeline patientId={7} /> }]);

describe('the timeline', () => {
  beforeEach(() => {
    server.use(
      http.get(apiPath('/patients/7/timeline'), () =>
        ok([
          item({ kind: 'followUp', id: 3, title: 'Follow-up due 2026-12-31', status: 'planned' }),
          item({ kind: 'document', id: 4, title: 'Chest', detail: 'medicalReport' }),
          item({ kind: 'encounter', id: 5, status: 'signed' }),
          item({ kind: 'vitals', id: 6, title: 'Vital signs', detail: 'BP 126/82 mmHg' }),
          item({ kind: 'letter', id: 7, title: 'Chest pain', detail: 'Dr. Omar Siddiqui\nCity Heart Hospital, Lahore' }),
        ]),
      ),
    );
  });

  it('writes a due date and a document’s type for a reader, not as the server stores them', async () => {
    show();
    const followUp = await screen.findByRole('button', { name: /^Follow-up due/ });
    expect(followUp).not.toHaveTextContent('2026-12-31');
    expect(followUp).toHaveTextContent('31');
    expect(screen.getByText('Medical report')).toBeInTheDocument();
    expect(screen.queryByText('medicalReport')).not.toBeInTheDocument();
    expect(screen.getByText('Dr. Omar Siddiqui, City Heart Hospital, Lahore')).toBeInTheDocument();
  });

  it('opens each entry where it is kept', async () => {
    show();
    expect(await screen.findByRole('link', { name: 'Fever and cough' })).toHaveAttribute('href', '/consultations/5');
    expect(screen.getByRole('link', { name: 'Vital signs' })).toHaveAttribute('href', '/patients/7?tab=vitals');
    expect(screen.getByRole('button', { name: 'Chest' })).toBeInTheDocument();
  });

  it('opens a follow-up over the timeline, for it has no page of its own', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(apiPath('/follow-ups/3'), () =>
        ok({
          id: 3, patientId: 7, patientName: 'Amna Bibi', encounterId: null, doctorId: 2, doctorName: 'Dr. Sara Khan',
          dueOn: '2026-12-31', status: 'planned', goals: 'Blood pressure under control', instructions: null, outcome: null,
          appointmentId: null,
        }),
      ),
    );
    show();
    await user.click(await screen.findByRole('button', { name: /^Follow-up due/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Amna Bibi' });
    expect(within(drawer).getByText('Blood pressure under control')).toBeInTheDocument();
  });

  it('offers only the types this patient has, and shows the one chosen', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('combobox', { name: 'All types' }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Consultation', 'Vitals', 'Document', 'Follow-up', 'Letter']);
    await user.click(options[1]!);
    expect(screen.getByRole('link', { name: 'Vital signs' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Fever and cough' })).not.toBeInTheDocument();
  });
});
