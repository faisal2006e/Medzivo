import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import PrescriptionPage from './PrescriptionPage';

const LINE = {
  medicineId: null, medicineName: 'Amoxicillin', genericName: null, strength: null, form: null, route: null, dosage: '1 capsule',
  frequency: null, duration: null, quantity: null, mealTiming: null, instructions: null, instructionsUrdu: null,
};
const SAVED = {
  id: 9, number: 'RX-000009', patientId: 7, patientName: 'Ayesha Malik', patientMrn: 'MR-000001', doctorId: 2, doctorName: 'Dr. Sara Khan',
  branchId: 1, branchName: 'Main clinic', encounterId: null, issuedOn: '2026-12-28', status: 'draft', isMine: true, notes: null, notesUrdu: null,
  allergyOverride: null, signedAt: null, signedBy: null, releasedAt: null, cancelReason: null, rowVersion: 'AAAAAAAAB9E=', items: [LINE],
};

/** A doctor who may write and sign, on the page of a new prescription for patient 7; signing answers `refusal`. */
function writeNew(refusal: () => Response) {
  server.use(
    http.get(apiPath('/patients/7'), () => ok({ id: 7, mrn: 'MR-000001', fullName: 'Ayesha Malik', emergencyUntil: null })),
    http.get(apiPath('/patients/7/allergies'), () => ok([])),
    http.get(apiPath('/doctors/mine'), () => ok({ id: 2, displayName: 'Dr. Sara Khan', signatureUrl: '/files/s.png' })),
    http.post(apiPath('/prescriptions'), () => ok(SAVED)),
    http.get(apiPath('/prescriptions/9'), () => ok(SAVED)),
    http.post(apiPath('/prescriptions/9/sign'), refusal),
  );
  renderRoutes(
    [
      { path: '/prescriptions/new', element: <PrescriptionPage /> },
      { path: '/prescriptions/:id', element: <PrescriptionPage /> },
    ],
    {
      initialEntries: ['/prescriptions/new?patientId=7'],
      auth: fakeAuth(
        makeUser({
          permissions: [P.Prescription.View, P.Prescription.Write, P.Prescription.Sign, P.Clinical.View],
          doctor: { id: 2, name: 'Dr. Sara Khan' },
        }),
      ),
    },
  );
}

describe('signing a prescription', () => {
  it('asks once, and brings the allergy warning along to the page of the one just saved', async () => {
    const user = userEvent.setup();
    const signed = vi.fn<() => void>();
    writeNew(() => {
      signed();
      return fail(422, 'ALLERGY_CONFLICT', 'Allergic', {
        meta: { alerts: [{ medicine: 'Amoxicillin', substance: 'Penicillin', severity: 'severe', reaction: null }] },
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Write your own' }));
    await user.keyboard('Amoxicillin');
    await user.click(screen.getByRole('button', { name: 'Sign' }));
    const question = await screen.findByRole('alertdialog', { name: 'Sign this prescription?' });
    expect(signed).not.toHaveBeenCalled();
    await user.click(within(question).getByRole('button', { name: 'Sign' }));
    expect(await screen.findByText(/Amoxicillin: allergic to Penicillin \(severe\)/)).toBeInTheDocument();
    expect(signed).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog', { name: 'Sign this prescription?' })).not.toBeInTheDocument();
    // Not signed after all: the keyboard is back where signing began.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign' })).toHaveFocus());
  });

  it('marks the medicine the server objects to, on the page of the one just saved', async () => {
    const user = userEvent.setup();
    writeNew(() => fail(422, 'VALIDATION_ERROR', 'Check the medicines.', { fields: { 'items[0].dosage': ['Say how much to take.'] } }));
    await user.click(await screen.findByRole('button', { name: 'Write your own' }));
    await user.keyboard('Amoxicillin');
    await user.click(screen.getByRole('button', { name: 'Sign' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign' }));
    expect(await screen.findByText('Say how much to take.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Ayesha Malik/ })).toBeInTheDocument();
  });

  it('keeps the keyboard on the page when the last medicine is removed', async () => {
    const user = userEvent.setup();
    writeNew(() => fail(500, 'INTERNAL', 'No.'));
    const write = await screen.findByRole('button', { name: 'Write your own' });
    await user.click(write);
    await user.keyboard('Amoxicillin');
    await user.click(write);
    await user.keyboard('Paracetamol');
    await user.click(screen.getByRole('button', { name: 'Remove Paracetamol' }));
    expect(screen.getByLabelText('Dose')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Remove Amoxicillin' }));
    expect(screen.getByRole('combobox', { name: 'Find a medicine…' })).toHaveFocus();
  });
});
