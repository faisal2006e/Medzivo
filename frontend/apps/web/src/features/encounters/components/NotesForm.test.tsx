import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { DiagnosisLine, EncounterDto } from '@/types/api';
import type { Notes } from '../api';
import { NotesForm } from './NotesForm';
import { SignedNotes } from './SignedNotes';

const line = (name: string, isPrimary: boolean): DiagnosisLine => ({ diagnosisId: 1, code: null, name, isPrimary, isConfirmed: true, notes: null });

function Form() {
  const [notes, setNotes] = useState({ templateId: null, templateValues: {}, diagnoses: [line('Typhoid fever', true), line('Dehydration', false)] } as unknown as Notes);
  return (
    <NotesForm
      heading="CON-000003"
      visit={{ patientId: 4, encounterId: 3 }}
      notes={notes}
      templates={[]}
      errors={{}}
      onChange={(over) => setNotes((before) => ({ ...before, ...over }))}
    />
  );
}

beforeEach(() => server.use(http.get(apiPath('/patients/4/timeline'), () => ok([]))));

it('keeps a main diagnosis, and the keyboard among them, when lines are removed', async () => {
  const user = userEvent.setup();
  renderRoutes([{ path: '/', element: <Form /> }]);
  await user.click(await screen.findByRole('button', { name: 'Remove Typhoid fever' }));
  const left = screen.getByText('Dehydration').closest('li')!;
  expect(within(left).getByText('Main')).toBeInTheDocument();
  expect(left).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Remove Dehydration' }));
  expect(screen.queryByText('Dehydration')).not.toBeInTheDocument();
  expect(document.body).not.toHaveFocus();
});

const signed = (amendments: unknown[]) =>
  ({
    id: 3, patientId: 4, status: 'signed', doctorName: 'Dr. Sara Khan', chiefComplaint: 'Fever', templateValues: null, diagnoses: [], amendments,
    signedAt: '2026-12-28T18:36:00Z', releasedAt: null, followUpOn: null, isIntact: true,
  }) as unknown as EncounterDto;

const show = (encounter: EncounterDto) =>
  renderRoutes([{ path: '/', element: <SignedNotes heading="CON-000003" encounter={encounter} template={null} mayAmend={false} onPlanFollowUp={vi.fn<() => void>()} /> }]);

it('does not call the text unchanged once it was amended', async () => {
  const { unmount } = show(signed([]));
  expect(await screen.findByText('The signed text has not been changed.')).toBeInTheDocument();
  unmount();
  show(signed([{ id: 1, section: 'chiefComplaint', before: 'Fever', after: 'Fever and cough', reason: 'More detail', by: 'sara', at: '2026-12-28T19:00:00Z' }]));
  expect(await screen.findByText(/It was amended later/)).toBeInTheDocument();
  expect(screen.queryByText('The signed text has not been changed.')).not.toBeInTheDocument();
});
