import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { BRANCH_ITEMS, lookupHandler } from '@/test/lookups';
import { fakeAuth, renderRoutes } from '@/test/render';
import { makeCatalog, makeDailyResult } from '@/test/reports';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import { fmt } from '@/utils/format';
import { addDays } from '../dates';
import type { ReportFile, ReportFileKind } from '../exports';
import ReportViewerPage from './ReportViewerPage';

const saved = vi.hoisted(() => [] as Array<{ kind: string; file: unknown }>);
vi.mock('../exports', () => ({
  saveReport: async (kind: ReportFileKind, file: ReportFile) => {
    saved.push({ kind, file });
  },
}));

interface Calls {
  runs: Array<Record<string, string>>;
  exports: Array<Record<string, string>>;
}

function renderViewer(
  url: string,
  { canExport = true, calls = { runs: [], exports: [] } as Calls } = {},
) {
  server.use(
    mswHttp.get(apiPath('/reports'), () => ok(makeCatalog({ canExport }))),
    mswHttp.get(apiPath('/reports/favorites'), () => ok({ reportIds: [] })),
    mswHttp.post(apiPath('/reports/consultations-daily/run'), async ({ request }) => {
      calls.runs.push((await request.json()) as Record<string, string>);
      return ok(makeDailyResult());
    }),
    mswHttp.post(apiPath('/reports/consultations-daily/export'), async ({ request }) => {
      calls.exports.push((await request.json()) as Record<string, string>);
      return ok(makeDailyResult({ generatedAt: '2026-09-14T11:00:00.000Z' }));
    }),
    lookupHandler('/reports/lookups/branch', BRANCH_ITEMS),
  );
  const permissions = [P.Report.Clinical, ...(canExport ? [P.Report.Export] : [])];
  return renderRoutes([{ path: '/reports/:reportId', element: <ReportViewerPage /> }], {
    initialEntries: [url],
    auth: fakeAuth(makeUser({ id: 7, permissions })),
  });
}

describe('the report viewer', () => {
  afterEach(() => {
    saved.length = 0;
    localStorage.clear();
  });

  it('runs the choices in the address, and says what they were', async () => {
    const calls: Calls = { runs: [], exports: [] };
    renderViewer('/reports/consultations-daily?preset=week&branchId=2', { calls });
    const today = fmt().today();

    expect(await screen.findByRole('heading', { name: 'Daily consultations' })).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.runs).toEqual([{ from: addDays(today, -6), branchId: '2', to: today }]),
    );

    // The choices, named: the branch by its name, the dates with their preset.
    expect(await screen.findByText('Riverside')).toBeInTheDocument();
    expect(screen.getByText(/\(Last 7 days\)/)).toBeInTheDocument();

    // The figures over the whole result, the server's note, and who ran it.
    expect(await screen.findByText('Signed in the period')).toBeInTheDocument();
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('32.1%')).toBeInTheDocument();
    expect(screen.getByText('Cancelled ones are counted apart.')).toBeInTheDocument();
    expect(screen.getByText(/by Aisha Khan/)).toBeInTheDocument();
    expect(screen.getByText(/2 rows/)).toBeInTheDocument();
  });

  it('exports through the export run — the same choices, audited by the server — and not the rows on screen', async () => {
    const user = userEvent.setup();
    const calls: Calls = { runs: [], exports: [] };
    renderViewer('/reports/consultations-daily?from=2026-08-03&to=2026-08-09', { calls });

    await screen.findByText('Signed in the period');
    await user.click(screen.getByRole('button', { name: 'Excel workbook' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(calls.exports).toEqual([{ from: '2026-08-03', to: '2026-08-09' }]);
    expect(saved[0]).toMatchObject({
      kind: 'excel',
      file: { result: { generatedAt: '2026-09-14T11:00:00.000Z' }, totalLabel: 'Total' },
    });
  });

  it('offers no export to a role without Report.Export', async () => {
    renderViewer('/reports/consultations-daily', { canExport: false });
    await screen.findByText('Signed in the period');
    expect(screen.queryByRole('button', { name: 'Excel workbook' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  });

  it('changes the choices through the dialog, into the address', async () => {
    const user = userEvent.setup();
    const calls: Calls = { runs: [], exports: [] };
    const { router } = renderViewer('/reports/consultations-daily', { calls });

    await screen.findByText('Signed in the period');
    await user.click(screen.getByRole('button', { name: 'Change choices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Daily consultations' });
    await user.click(within(dialog).getByLabelText('Period'));
    await user.click(await screen.findByRole('option', { name: 'Yesterday' }));
    await user.click(within(dialog).getByRole('button', { name: 'Run report' }));

    await waitFor(() => expect(router.state.location.search).toBe('?preset=yesterday'));
    const yesterday = addDays(fmt().today(), -1);
    await waitFor(() => expect(calls.runs.at(-1)).toEqual({ from: yesterday, to: yesterday }));
  });

  it('says a report the role may not run is not available', async () => {
    renderViewer('/reports/made-up');
    expect(await screen.findByText('This report is not available')).toBeInTheDocument();
  });

  it("shows the server's reasons when the choices are refused", async () => {
    server.use(
      mswHttp.post(apiPath('/reports/consultations-daily/run'), () =>
        fail(400, 'VALIDATION_ERROR', 'That report could not be run with these choices.', {
          fields: { to: ['At most 731 days at a time.'] },
        }),
      ),
    );
    renderRoutes([{ path: '/reports/:reportId', element: <ReportViewerPage /> }], {
      initialEntries: ['/reports/consultations-daily?from=2020-01-01&to=2026-01-01'],
      auth: fakeAuth(makeUser({ permissions: [P.Report.Clinical] })),
    });
    server.use(
      mswHttp.get(apiPath('/reports'), () => ok(makeCatalog())),
      mswHttp.get(apiPath('/reports/favorites'), () => ok({ reportIds: [] })),
    );

    expect(
      await screen.findByText('The report could not run with these choices'),
    ).toBeInTheDocument();
    expect(screen.getByText('At most 731 days at a time.')).toBeInTheDocument();
  });
});
