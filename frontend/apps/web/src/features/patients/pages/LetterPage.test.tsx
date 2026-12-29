import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { makePatient } from '../fixtures';
import LetterPage from './LetterPage';

const print = vi.hoisted(() => vi.fn<(kind: string, id: number) => Promise<void>>(async () => undefined));
vi.mock('@/features/printing/usePrint', () => ({ usePrint: () => ({ print, printing: false }) }));

const PERMISSIONS = [P.Patient.View, P.Clinical.View, P.Encounter.Write, P.Encounter.Sign];

function show(at: string, doctor: { id: number; name: string } | null = { id: 2, name: 'Dr. Sara Khan' }) {
  return renderRoutes(
    [
      { path: '/patients/:id/letters/new', element: <LetterPage /> },
      { path: '/patients/:id', element: <p>the patient</p> },
      { path: '/consultations/:id', element: <p>the consultation</p> },
    ],
    { initialEntries: [at], auth: fakeAuth(makeUser({ permissions: PERMISSIONS, doctor })) },
  );
}

describe('writing a letter', () => {
  const sent = vi.fn<(body: unknown) => void>();
  beforeEach(() => {
    sent.mockClear();
    print.mockClear();
    server.use(
      http.get(apiPath('/patients/7'), () => ok(makePatient())),
      http.get(apiPath('/patients/7/allergies'), () => ok([])),
      http.get(apiPath('/doctors/mine'), () => ok({ id: 2, displayName: 'Dr. Sara Khan', signatureUrl: null })),
      http.post(apiPath('/letters'), async ({ request }) => {
        sent(await request.json());
        return ok({ id: 40 });
      }),
    );
  });

  it('names the patient and the recipient before it signs, then prints and goes back', async () => {
    const user = userEvent.setup();
    const { router } = show('/patients/7/letters/new');
    await user.type(await screen.findByRole('textbox', { name: /^To/ }), 'Dr. Omar Siddiqui{Enter}City Heart Hospital');
    await user.type(screen.getByRole('textbox', { name: /^Subject/ }), ' Chest pain ');
    await user.click(screen.getByRole('button', { name: 'Sign and print' }));
    // Nothing to sign yet: the letter itself is empty.
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: /^Letter/ }), 'Thank you for seeing her.');
    await user.click(screen.getByRole('button', { name: 'Sign and print' }));
    const question = await screen.findByRole('alertdialog', { name: 'Sign this letter?' });
    expect(within(question).getByText('Amna Bibi')).toBeInTheDocument();
    expect(within(question).getByText('Referral letter to Dr. Omar Siddiqui')).toBeInTheDocument();
    expect(await within(question).findByText(/You have no signature yet/)).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();

    await user.click(within(question).getByRole('button', { name: 'Sign and print' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/patients/7'));
    expect(router.state.location.search).toBe('?tab=letters');
    expect(sent).toHaveBeenCalledWith({
      patientId: 7,
      branchId: 1,
      encounterId: null,
      kind: 'referral',
      recipient: 'Dr. Omar Siddiqui\nCity Heart Hospital',
      subject: 'Chest pain',
      body: 'Thank you for seeing her.',
    });
    expect(print).toHaveBeenCalledWith('letter', 40);
  });

  it('belongs to the visit it was begun in', async () => {
    const user = userEvent.setup();
    const { router } = show('/patients/7/letters/new?encounterId=5');
    expect(await screen.findByRole('link', { name: 'Consultation' })).toHaveAttribute('href', '/consultations/5');
    await user.type(screen.getByRole('textbox', { name: /^To/ }), 'Dr. Omar');
    await user.type(screen.getByRole('textbox', { name: /^Subject/ }), 'Referral');
    await user.type(screen.getByRole('textbox', { name: /^Letter/ }), 'Please see her.');
    await user.click(screen.getByRole('button', { name: 'Sign and print' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign and print' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/consultations/5'));
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ encounterId: 5 }));
  });

  it('is for whatever opened it last while nothing is written, and stays where it was begun after that', async () => {
    const user = userEvent.setup();
    const { router } = show('/patients/7/letters/new?encounterId=5');
    expect(await screen.findByRole('link', { name: 'Consultation' })).toHaveAttribute('href', '/consultations/5');
    await act(() => router.navigate('/patients/7/letters/new'));
    expect(await screen.findByRole('link', { name: 'Letters' })).toHaveAttribute('href', '/patients/7?tab=letters');

    await user.type(screen.getByRole('textbox', { name: /^To/ }), 'Dr. Omar');
    await act(() => router.navigate('/patients/7/letters/new?encounterId=5'));
    expect(screen.getByRole('link', { name: 'Letters' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Consultation' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^To/ })).toHaveValue('Dr. Omar');
  });

  it('says why somebody who is not a doctor cannot write one', async () => {
    show('/patients/7/letters/new', null);
    expect(await screen.findByText('Only a doctor writes letters')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign and print' })).not.toBeInTheDocument();
  });
});
