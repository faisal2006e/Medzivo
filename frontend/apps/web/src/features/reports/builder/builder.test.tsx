import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import ReportBuilderPage from './pages/ReportBuilderPage';
import ReportDesignerPage from './pages/ReportDesignerPage';
import type { CustomReportDto, ReportSourceDto, SaveCustomReportRequest } from './types';

/**
 * Building a report (docs/32 §4).
 *
 * What matters here is what the designer *sends*: a blueprint naming the source's own fields, what
 * is grouped and what is worked out across the group. The engine that turns one into SQL is proved
 * against a real database in the backend's own tests; this is about the screen saying what the
 * person on it meant.
 */

const SOURCE: ReportSourceDto = {
  id: 'sale-lines',
  name: 'Sold items',
  description: 'One row per item sold.',
  category: 'sales',
  parameters: [{ kind: 'dateRange', required: true, default: 'month', arguments: ['from', 'to'] }],
  fields: [
    { key: 'businessDate', label: 'Date', type: 'date', groupable: true, summable: false, isNumber: false },
    { key: 'productName', label: 'Product', type: 'text', groupable: true, summable: false, isNumber: false },
    { key: 'quantity', label: 'Quantity', type: 'quantity', groupable: false, summable: true, isNumber: true },
    { key: 'netAmount', label: 'Net', type: 'money', groupable: false, summable: true, isNumber: true },
  ],
};

const SAVED: CustomReportDto = {
  id: 7,
  reportId: 'custom-7',
  name: 'Best sellers this month',
  description: null,
  source: 'sale-lines',
  sourceName: 'Sold items',
  category: 'sales',
  isActive: true,
  createdAt: '2026-10-06T09:00:00.000Z',
  updatedAt: null,
  rowVersion: 'AAAAAAAAF00=',
  blueprint: {
    source: 'sale-lines',
    columns: [
      { key: 'productName', field: 'productName', group: true },
      { key: 'quantity', field: 'quantity', aggregate: 'sum', total: true },
    ],
    filters: [],
    sort: [{ key: 'quantity', descending: true }],
    limit: 20,
    chart: null,
  },
};

const sources = () => mswHttp.get(apiPath('/report-builder/sources'), () => ok([SOURCE]));

function openDesigner(address = '/reports/builder/new') {
  renderRoutes([{ path: '/reports/builder/:reportId', element: <ReportDesignerPage /> }], {
    initialEntries: [address],
    auth: fakeAuth(makeUser({ permissions: [P.Report.Build, P.Report.Clinical] })),
  });
}

describe('the report builder', () => {
  it('lists the reports this clinic built for itself', async () => {
    server.use(mswHttp.get(apiPath('/report-builder'), () => ok([SAVED])));
    renderRoutes([{ path: '/reports/builder', element: <ReportBuilderPage /> }], {
      initialEntries: ['/reports/builder'],
      auth: fakeAuth(makeUser({ permissions: [P.Report.Build] })),
    });

    expect(await screen.findByText('Best sellers this month')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Sold items' })).toBeInTheDocument();
  });

  it('sends the columns that were chosen, with what each does across a group', async () => {
    const sent: SaveCustomReportRequest[] = [];
    server.use(
      sources(),
      mswHttp.post(apiPath('/report-builder'), async ({ request }) => {
        sent.push((await request.json()) as SaveCustomReportRequest);
        return ok({ ...SAVED, id: 9 });
      }),
    );
    const user = userEvent.setup();
    openDesigner();

    await user.type(await screen.findByLabelText(/^Name/), 'Best sellers');

    // Pick the source, then build it out of its own fields.
    await user.click(await screen.findByLabelText(/Data source/));
    await user.click(await screen.findByRole('option', { name: 'Sold items' }));

    await user.click(await screen.findByRole('button', { name: /Product/ }));
    await user.click(screen.getByRole('button', { name: /Quantity/ }));

    // Group by the product: the quantity then has to say how it survives the grouping.
    await user.click(screen.getByRole('checkbox', { name: 'Group by Product' }));
    expect(await screen.findByLabelText('Combine Quantity as')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    const blueprint = sent[0]!.blueprint;
    expect(blueprint.source).toBe('sale-lines');
    expect(blueprint.columns.map((column) => column.field)).toEqual(['productName', 'quantity']);
    expect(blueprint.columns[0]!.group).toBe(true);
    expect(blueprint.columns[1]!.aggregate).toBe('sum');
    expect(blueprint.columns[1]!.total).toBe(true);
  });

  it('says so when somebody else changed the report first, and loads what they saved', async () => {
    let current = SAVED;
    const sent: SaveCustomReportRequest[] = [];
    server.use(
      sources(),
      mswHttp.get(apiPath('/report-builder/7'), () => ok(current)),
      mswHttp.put(apiPath('/report-builder/7'), async ({ request }) => {
        sent.push((await request.json()) as SaveCustomReportRequest);
        return sent.length === 1
          ? fail(409, 'CONCURRENCY_CONFLICT', 'This record was changed by someone else.')
          : ok({ ...current, rowVersion: 'AAAAAAAAF20=' });
      }),
    );
    const user = userEvent.setup();
    openDesigner('/reports/builder/7');

    expect(await screen.findByRole('heading', { name: 'Edit report' })).toBeInTheDocument();
    // The heading is there while it is read as well.
    expect(await screen.findByText('Everything is saved')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Name/), ' and more');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
    // Ctrl+S is the Save button, on this page too.
    await user.keyboard('{Control>}s{/Control}');

    const notice = await screen.findByRole('alert');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Best sellers this month and more');

    current = { ...SAVED, name: 'Best sellers', rowVersion: 'AAAAAAAAF10=' };
    await user.click(within(notice).getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveValue('Best sellers'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Name/), ' again');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    // The version it was loaded with, so the next conflict is noticed as well.
    expect(sent.map((body) => body.rowVersion)).toEqual(['AAAAAAAAF00=', 'AAAAAAAAF10=']);
  });

  it('does not call saved what was typed while the save was on its way', async () => {
    const sent: SaveCustomReportRequest[] = [];
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      sources(),
      mswHttp.get(apiPath('/report-builder/7'), () => ok(SAVED)),
      mswHttp.put(apiPath('/report-builder/7'), async ({ request }) => {
        sent.push((await request.json()) as SaveCustomReportRequest);
        await answered;
        return ok({ ...SAVED, rowVersion: 'AAAAAAAAF10=' });
      }),
    );
    const user = userEvent.setup();
    openDesigner('/reports/builder/7');

    await user.type(await screen.findByLabelText(/^Name/), ' now');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(screen.getByLabelText(/^Name/), ' and later');
    answer();

    expect(await screen.findAllByText('The report is saved.')).not.toHaveLength(0);
    expect(sent[0]!.name).toBe('Best sellers this month now');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Best sellers this month now and later');
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
  });

  it('shows what a blueprint would answer before it is saved', async () => {
    server.use(
      sources(),
      mswHttp.post(apiPath('/report-builder/preview'), () =>
        ok({
          report: { id: 'custom-0', name: 'Preview', category: 'sales', description: '', icon: 'sliders', keywords: [], parameters: [] },
          columns: [
            { key: 'productName', label: 'Product', type: 'text', total: false, requires: null, vocabulary: null, hidden: false },
            { key: 'quantity', label: 'Quantity', type: 'quantity', total: true, requires: null, vocabulary: null, hidden: false },
          ],
          rows: [
            { productName: 'Milk Pak 1L', quantity: '96' },
            { productName: 'Cola 1.5L', quantity: '74' },
          ],
          summary: [],
          totals: { quantity: '170' },
          note: null,
          generatedAt: '2026-10-06T10:00:00.000Z',
          generatedBy: 'sara',
          totalRows: 2,
          truncated: false,
          arguments: { from: '2026-10-01', to: '2026-10-31' },
          chart: { kind: 'bars', label: 'productName', values: ['quantity'] },
        }),
      ),
    );
    const user = userEvent.setup();
    openDesigner();

    await user.click(await screen.findByLabelText(/Data source/));
    await user.click(await screen.findByRole('option', { name: 'Sold items' }));
    await user.click(screen.getByRole('button', { name: 'Run preview' }));

    expect((await screen.findAllByText('Milk Pak 1L')).length).toBeGreaterThan(0);
    // The footer total is the server's, over the whole result rather than the rows shown.
    expect(screen.getByText('170')).toBeInTheDocument();
    // And the chart it asked for is drawn, from the same rows.
    expect(await screen.findByRole('list', { name: 'Quantity by product' })).toBeInTheDocument();
  });

  it('refuses nothing itself — the server says what a blueprint cannot do', async () => {
    server.use(
      sources(),
      mswHttp.post(apiPath('/report-builder/preview'), () =>
        new Response(
          JSON.stringify({
            isSuccess: false,
            statusCode: 400,
            message: '“productName” is not a number, so it cannot be worked out with.',
            response: null,
            errors: { code: 'VALIDATION_ERROR', fields: {}, traceId: 'x' },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const user = userEvent.setup();
    openDesigner();

    await user.click(await screen.findByLabelText(/Data source/));
    await user.click(await screen.findByRole('option', { name: 'Sold items' }));
    await user.click(screen.getByRole('button', { name: 'Run preview' }));

    expect((await screen.findAllByText(/is not a number/)).length).toBeGreaterThan(0);
  });
});
