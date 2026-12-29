import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderWithProviders } from '@/test/render';
import { SupportBanner } from './SupportBanner';

function supportUser(endsAt: string) {
  return makeUser({
    username: 'medicore-support',
    fullName: 'Medzivo Support',
    isSupport: true,
    support: {
      sessionId: 9,
      staffName: 'Olivia Owner',
      staffEmail: 'owner@medicore.test',
      reason: 'Receipts print twice on till 2',
      endsAt,
    },
  });
}

describe('SupportBanner', () => {
  it('says who from Medzivo is signed in, why and until when, and ends the visit on request', async () => {
    const logout = vi.fn<() => Promise<void>>(async () => undefined);
    const inAnHour = new Date(Date.now() + 3_600_000).toISOString();
    renderWithProviders(<SupportBanner />, { auth: fakeAuth(supportUser(inAnHour), { logout }) });

    const banner = screen.getByRole('region', { name: 'Signed in as Medzivo Support' });
    expect(banner).toHaveTextContent('Signed in as Medzivo Support');
    expect(banner).toHaveTextContent('Olivia Owner (owner@medicore.test)');
    expect(banner).toHaveTextContent('Reason: Receipts print twice on till 2');
    expect(banner).toHaveTextContent(/Ends at/);
    expect(logout).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole('button', { name: 'End the visit' }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('signs out by itself when the visit is over', async () => {
    const logout = vi.fn<() => Promise<void>>(async () => undefined);
    renderWithProviders(<SupportBanner />, {
      auth: fakeAuth(supportUser(new Date(Date.now() - 1000).toISOString()), { logout }),
    });

    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it('shows nothing to the clinic’s own users', () => {
    renderWithProviders(<SupportBanner />, { auth: fakeAuth(makeUser()) });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
