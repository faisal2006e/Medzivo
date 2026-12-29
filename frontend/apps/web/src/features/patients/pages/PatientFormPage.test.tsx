import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/api/queryKeys';
import { BRANCH_ITEMS, lookupHandler } from '@/test/lookups';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { makePatient } from '../fixtures';
import PatientFormPage from './PatientFormPage';

function show(at: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  server.use(lookupHandler('/branches/lookup', BRANCH_ITEMS));
  const view = renderRoutes(
    [
      { path: '/patients/new', element: <PatientFormPage /> },
      { path: '/patients/:id/edit', element: <PatientFormPage /> },
      { path: '/patients/:id', element: <p>the record</p> },
    ],
    {
      initialEntries: [at],
      queryClient,
      auth: fakeAuth(makeUser({ permissions: [P.Patient.View, P.Patient.Create, P.Patient.Update] })),
    },
  );
  return { ...view, queryClient };
}

describe('registering a patient', () => {
  it('asks when it may be somebody already there, and registers them as new only when told to', async () => {
    const user = userEvent.setup();
    const sent = vi.fn<(body: unknown) => void>();
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post(apiPath('/patients'), async ({ request }) => {
        const body = (await request.json()) as { confirmedNew?: boolean };
        sent(body);
        if (sent.mock.calls.length > 1) await answered;
        return sent.mock.calls.length > 1
          ? ok(makePatient({ id: 21, code: 'MR-000021' }))
          : fail(409, 'DUPLICATE_PATIENT', 'Somebody like this is registered.', {
              meta: { matches: [{ id: 7, code: 'MR-000007', fullName: 'Amna Bibi', dateOfBirth: '1985-03-10', phone: null }] },
            });
      }),
    );
    const { router } = show('/patients/new');
    await user.type(await screen.findByRole('textbox', { name: /Full name/ }), 'Amna Bibi');
    await user.click(screen.getByRole('combobox', { name: /Gender/ }));
    await user.click(await screen.findByRole('option', { name: 'Female' }));
    await user.click(screen.getByRole('button', { name: 'Register' }));

    const question = await screen.findByRole('dialog', { name: 'This may be somebody you already have' });
    expect(within(question).getByText('MR-000007')).toBeInTheDocument();
    expect(within(question).getByText('Born 10/03/1985 · No phone recorded')).toBeInTheDocument();
    expect(within(question).getByRole('link', { name: /^Open this patient/ })).toHaveAttribute('href', '/patients/7');
    await user.click(within(question).getByRole('button', { name: 'Register as new' }));
    // While it is on its way the question stays: closing it would look like it was stopped.
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    expect(within(question).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(question).toBeInTheDocument();
    answer();
    await waitFor(() => expect(router.state.location.pathname).toBe('/patients/21'));
    expect(sent.mock.calls[0]![0]).not.toEqual(sent.mock.calls[1]![0]);
  });
});

describe('editing a patient', () => {
  it('keeps what is being typed when the record is read again, and offers the newer one after a conflict', async () => {
    const user = userEvent.setup();
    let version = makePatient();
    const sent = vi.fn<(body: unknown) => void>();
    server.use(
      http.get(apiPath('/patients/7'), () => ok(version)),
      http.put(apiPath('/patients/7'), async ({ request }) => {
        sent(await request.json());
        return fail(409, 'CONCURRENCY_CONFLICT', 'Somebody else saved it first.');
      }),
    );
    const { queryClient } = show('/patients/7/edit');
    const city = await screen.findByRole('textbox', { name: 'City' });
    expect(screen.getByRole('heading', { level: 1, name: 'Edit patient' })).toBeInTheDocument();
    expect(screen.getByText('Amna Bibi, MR-000007')).toBeInTheDocument();
    await user.type(city, 'Lahore');

    version = makePatient({ rowVersion: 'v2', city: 'Karachi' });
    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.patients.detail(7) }));
    expect(screen.getByRole('textbox', { name: 'City' })).toHaveValue('Lahore');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(await screen.findByRole('button', { name: 'Load the latest' }));
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ rowVersion: 'v1', city: 'Lahore' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'City' })).toHaveValue('Karachi'));
    expect(screen.queryByRole('button', { name: 'Load the latest' })).not.toBeInTheDocument();
  });

  it('follows the record while nobody has typed', async () => {
    let version = makePatient({ city: 'Lahore' });
    server.use(http.get(apiPath('/patients/7'), () => ok(version)));
    const { queryClient } = show('/patients/7/edit');
    expect(await screen.findByRole('textbox', { name: 'City' })).toHaveValue('Lahore');
    version = makePatient({ rowVersion: 'v2', city: 'Karachi' });
    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.patients.detail(7) }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'City' })).toHaveValue('Karachi'));
  });
});
