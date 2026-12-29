import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { apiPath, ok, server } from '@/test/server';
import { makePatient } from '../fixtures';
import { PortalPanel } from './ConsentPanel';

describe('a patient’s own sign-in', () => {
  it('goes back to the button that began it once the password was handed over', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(apiPath('/patients/7/portal'), () =>
        ok({ hasConsent: true, hasAccount: false, isActive: false, login: null, lastLoginAt: null }),
      ),
      http.post(apiPath('/patients/7/portal'), () => ok({ login: 'amna@example.test', oneTimePassword: 'one-time' })),
    );
    renderWithProviders(<PortalPanel patient={makePatient()} />);
    const begin = await screen.findByRole('button', { name: 'Give portal access' });
    await user.click(begin);
    const asked = await screen.findByRole('dialog', { name: 'Give portal access' });
    await user.click(within(asked).getByRole('button', { name: 'Create password' }));
    await user.click(await screen.findByRole('button', { name: 'I have handed it over' }));
    await waitFor(() => expect(begin).toHaveFocus());
  });
});
