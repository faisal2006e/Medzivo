import { screen } from '@testing-library/react';
import { http } from 'msw';
import { expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { FollowUpPart } from './FollowUpPart';

const show = () =>
  renderRoutes([
    { path: '/', element: <FollowUpPart patientId={4} encounterId={3} dueOn={null} onPlan={vi.fn<() => void>()} /> },
  ]);

it('says that the follow-up list was not read, so that one is not planned twice', async () => {
  server.use(http.get(apiPath('/patients/4/timeline'), () => fail(500, 'SERVER_ERROR', 'No')));
  show();
  expect(await screen.findByText(/The follow-up list could not be read/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Plan a follow-up' })).toBeInTheDocument();
});

it('says nothing of the kind when the list is empty', async () => {
  const read = vi.fn<() => void>();
  server.use(http.get(apiPath('/patients/4/timeline'), () => (read(), ok([]))));
  show();
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  expect(screen.queryByText(/could not be read/)).not.toBeInTheDocument();
});
