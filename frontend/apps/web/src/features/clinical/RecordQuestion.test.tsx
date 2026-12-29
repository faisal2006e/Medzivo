import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { GiveToPatient } from './GiveToPatient';
import { FinalDialog, type RecordKind } from './RecordQuestion';

const doctor = fakeAuth(makeUser({ doctor: { id: 2, name: 'Dr. Sara Khan' } }));
const ask = (of: RecordKind, onConfirm = vi.fn<() => void>()) => {
  renderRoutes(
    [{ path: '/', element: <FinalDialog of={of} patient="Bilal Ahmed" record="CON-000002" pending={false} onConfirm={onConfirm} onClose={vi.fn<() => void>()} /> }],
    { auth: doctor },
  );
  return onConfirm;
};
const signature = (signatureUrl: string | null) =>
  server.use(http.get(apiPath('/doctors/mine'), () => ok({ id: 2, displayName: 'Dr. Sara Khan', signatureUrl })));

describe('the question before a signature', () => {
  it('names the patient and what becomes final, and signs once asked', async () => {
    const user = userEvent.setup();
    signature('/files/signature.png');
    const onConfirm = ask('consultation');
    const dialog = await screen.findByRole('alertdialog', { name: 'Sign this consultation?' });
    expect(within(dialog).getByText('Bilal Ahmed')).toBeInTheDocument();
    expect(within(dialog).getByText(/It becomes final/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Sign' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('shows where a signature is added when the server says there is none', async () => {
    signature(null);
    ask('prescription');
    expect(await screen.findByRole('link', { name: 'Add it in My profile' })).toHaveAttribute('href', '/profile');
  });

  it('says nothing of a signature where a result is verified', async () => {
    const asked = vi.fn<() => void>();
    server.use(http.get(apiPath('/doctors/mine'), () => (asked(), ok(null))));
    ask('results');
    expect(await screen.findByRole('alertdialog', { name: 'Verify these results?' })).toBeInTheDocument();
    expect(asked).not.toHaveBeenCalled();
  });
});

const give = (given: boolean) => {
  const onAct = vi.fn<(action: 'release' | 'withhold', said: string) => Promise<void>>().mockResolvedValue(undefined);
  renderRoutes([{ path: '/', element: <GiveToPatient of="consultation" patient="Bilal Ahmed" record="CON-000002" given={given} onAct={onAct} /> }]);
  return onAct;
};

describe('giving a record to its patient', () => {
  it('asks first, saying who will see it', async () => {
    const user = userEvent.setup();
    const onAct = give(false);
    await user.click(await screen.findByRole('button', { name: 'Give to patient' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Give this consultation to the patient?' });
    expect(within(dialog).getByText(/Private notes are never shown/)).toBeInTheDocument();
    expect(onAct).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Give to patient' }));
    expect(onAct).toHaveBeenCalledWith('release', expect.any(String));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('is taken back the same way, once the patient has it', async () => {
    const user = userEvent.setup();
    const onAct = give(true);
    expect(await screen.findByText('Given to patient')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take back' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Take back' }));
    expect(onAct).toHaveBeenCalledWith('withhold', expect.any(String));
  });
});
