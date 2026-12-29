import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { BRANCH_ITEMS, lookupHandler } from '@/test/lookups';
import { fakeAuth, renderRoutes } from '@/test/render';
import { makeCatalog } from '@/test/reports';
import { apiPath, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { recentReports, rememberedRun } from '../run';
import ReportsPage from './ReportsPage';

function Viewer() {
  const location = useLocation();
  return <p>Viewer at {`${location.pathname}${location.search}`}</p>;
}

function renderCatalog({ favorites = [] as string[], saved = [] as string[][] } = {}) {
  let current = favorites;
  server.use(
    mswHttp.get(apiPath('/reports'), () => ok(makeCatalog())),
    mswHttp.get(apiPath('/reports/favorites'), () => ok({ reportIds: current })),
    mswHttp.put(apiPath('/reports/favorites'), async ({ request }) => {
      const body = (await request.json()) as { reportIds: string[] };
      saved.push(body.reportIds);
      current = body.reportIds;
      return ok({ reportIds: current });
    }),
    lookupHandler('/reports/lookups/branch', BRANCH_ITEMS),
  );
  return renderRoutes(
    [
      { path: '/reports', element: <ReportsPage /> },
      { path: '/reports/:reportId', element: <Viewer /> },
    ],
    {
      initialEntries: ['/reports'],
      auth: fakeAuth(
        makeUser({ id: 7, permissions: [P.Report.Patients, P.Report.Clinical, P.Report.Laboratory] }),
      ),
    },
  );
}

describe('the report catalogue', () => {
  afterEach(() => localStorage.clear());

  it('groups what the user may run by area, and searches names, descriptions and keywords', async () => {
    const user = userEvent.setup();
    renderCatalog();

    expect(await screen.findByRole('heading', { name: 'Clinical' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Laboratory' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(screen.getByText('3 reports')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search reports' }), 'register');
    expect(screen.getByRole('button', { name: 'New patients' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Daily consultations' })).not.toBeInTheDocument();
  });

  it('stars a report on the server, and lists the starred ones first', async () => {
    const user = userEvent.setup();
    const saved: string[][] = [];
    renderCatalog({ saved });

    await user.click(await screen.findByRole('button', { name: 'Star Tests done' }));
    await waitFor(() => expect(saved).toEqual([['lab-tests']]));
    expect(await screen.findByRole('button', { name: 'Unstar Tests done' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // It moves to the group at the top, and is not listed a second time under its own area.
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Starred');
    expect(screen.getAllByRole('button', { name: 'Tests done' })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Laboratory' })).not.toBeInTheDocument();
  });

  it('asks its questions, then opens the report with the choices in the address', async () => {
    const user = userEvent.setup();
    const { router } = renderCatalog();

    await user.click(await screen.findByRole('button', { name: 'Daily consultations' }));
    const dialog = await screen.findByRole('dialog', { name: 'Daily consultations' });
    const period = within(dialog).getByLabelText('Period');
    expect(period).toHaveTextContent('This month');

    await user.click(period);
    await user.click(await screen.findByRole('option', { name: 'Last 7 days' }));
    await user.click(within(dialog).getByRole('button', { name: 'Run report' }));

    expect(
      await screen.findByText('Viewer at /reports/consultations-daily?preset=week'),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/reports/consultations-daily');

    // Run once, it is remembered for this user — and is the first of the recent ones.
    expect(recentReports(7)).toEqual(['consultations-daily']);
    expect(rememberedRun(7, 'consultations-daily')?.preset).toBe('week');
  });
});
