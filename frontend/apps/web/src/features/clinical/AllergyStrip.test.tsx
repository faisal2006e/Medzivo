import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderWithProviders } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { AllergyStrip } from './AllergyStrip';

const show = () =>
  renderWithProviders(<AllergyStrip patientId={7} />, { auth: fakeAuth(makeUser({ permissions: [P.Clinical.View] })) });
const PATH = apiPath('/patients/7/allergies');
const AMOXICILLIN = { id: 1, substance: 'Amoxicillin', category: 'drug', severity: 'severe', reaction: null, notedOn: null, isActive: true };

describe('the allergy line', () => {
  it('says it is checking, then what the patient must not be given', async () => {
    server.use(http.get(PATH, () => ok([AMOXICILLIN])));
    show();
    expect(screen.getByText(/Checking allergies/)).toBeInTheDocument();
    expect(await screen.findByText('Amoxicillin')).toBeInTheDocument();
    expect(screen.queryByText(/Checking allergies/)).not.toBeInTheDocument();
  });

  it('never reads as none when the list did not load, and can ask again', async () => {
    const user = userEvent.setup();
    server.use(http.get(PATH, () => fail(500, 'SERVER_ERROR', 'Broken')));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The allergy list could not be read');
    expect(screen.queryByText('No allergies recorded')).not.toBeInTheDocument();
    server.use(http.get(PATH, () => ok([])));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('No allergies recorded')).toBeInTheDocument());
  });
});
