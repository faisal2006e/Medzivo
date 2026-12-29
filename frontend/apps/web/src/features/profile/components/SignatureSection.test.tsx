import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderWithProviders } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import type { MeDto } from '@/types/auth';
import { P } from '@/types/permissions';
import { SignatureSection } from './SignatureSection';

const doctor = (signatureUrl: string | null) => ({ id: 2, displayName: 'Dr. Sara Khan', signatureUrl });
const show = (user: Partial<MeDto>) =>
  renderWithProviders(<SignatureSection />, { auth: fakeAuth(makeUser(user)) });

describe('a doctor’s own signature', () => {
  it('is added, seen as it prints, and removed after a question', async () => {
    const user = userEvent.setup();
    let stored: string | null = null;
    server.use(
      http.get(apiPath('/doctors/mine'), () => ok(doctor(stored))),
      http.post(apiPath('/doctors/2/signature'), () => ok(doctor((stored = '/media/signature.png')))),
      http.delete(apiPath('/doctors/2/signature'), () => ok(doctor((stored = null)))),
    );
    show({ permissions: [P.Encounter.Sign], doctor: { id: 2, name: 'Dr. Sara Khan' } });
    expect(await screen.findByText('No signature yet')).toBeInTheDocument();
    await user.upload(screen.getByLabelText('Signature'), new File(['x'], 'mine.png', { type: 'image/png' }));
    expect(await screen.findByRole('img')).toHaveAttribute('src', '/media/signature.png');
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('No signature yet')).toBeInTheDocument();
  });

  it('refuses a picture larger than the server takes, before it is sent', async () => {
    const user = userEvent.setup();
    const sent = vi.fn<() => void>();
    server.use(
      http.get(apiPath('/doctors/mine'), () => ok(doctor(null))),
      http.post(apiPath('/doctors/2/signature'), () => (sent(), ok(doctor(null)))),
    );
    show({ permissions: [P.Encounter.Sign], doctor: { id: 2, name: 'Dr. Sara Khan' } });
    await screen.findByText('No signature yet');
    const large = new File([new Uint8Array(1024 * 1024 + 1)], 'large.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Signature'), large);
    // Said on the screen and to a screen reader.
    expect((await screen.findAllByText('The picture is too large: 1 MB at most.')).length).toBeGreaterThan(0);
    expect(sent).not.toHaveBeenCalled();
  });

  it('is not there for somebody who signs nothing', () => {
    show({ permissions: [P.Patient.View], doctor: null });
    expect(screen.queryByText('Signature')).not.toBeInTheDocument();
  });
});
