import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http as mswHttp } from 'msw';
import { describe, expect, it } from 'vitest';
import { makeUser } from '@/test/fixtures';
import { fakeAuth, renderRoutes } from '@/test/render';
import { apiPath, fail, ok, server } from '@/test/server';
import { P } from '@/types/permissions';
import ReportSchedulesPage from './pages/ReportSchedulesPage';
import type { ReportScheduleDto, SaveReportScheduleRequest } from './types';

/**
 * Reports that send themselves (docs/32 §6).
 *
 * What matters is what the screen *sends*: when it goes, to whom, and which stretch of days it
 * covers — the last of which has to be a preset rather than two fixed dates, or every copy after the
 * first reports the same week for ever.
 */

const CATALOG = {
  canExport: true,
  reports: [
    {
      id: 'sales-daily',
      name: 'Sales by day',
      category: 'sales',
      description: '',
      icon: 'chart',
      keywords: [],
      parameters: [{ kind: 'dateRange', required: true, default: 'month', arguments: ['from', 'to'] }],
    },
  ],
};

const NIGHTLY: ReportScheduleDto = {
  id: 3,
  name: 'Nightly takings',
  reportId: 'sales-daily',
  reportName: 'Sales by day',
  cadence: 'daily',
  timeOfDay: '21:00:00',
  dayOfWeek: 'monday',
  dayOfMonth: 1,
  arguments: {},
  datePreset: 'yesterday',
  recipients: ['owner@example.com'],
  cc: [],
  bcc: [],
  separateCopies: false,
  emailTemplateId: null,
  attachFile: true,
  isActive: true,
  ownerName: 'sara',
  ownerCanStillRunIt: true,
  nextRunUtc: '2026-10-08T20:00:00.000Z',
  lastRunUtc: '2026-10-07T20:00:00.000Z',
  rowVersion: 'AAAAAAAAF00=',
};

const DESIGNS = [
  { id: 4, name: 'Evening figures', kind: 'report', subject: 'Takings', body: { subject: 'Takings', blocks: [], style: {} }, isDefault: true, isActive: true, createdAt: '2026-10-01T00:00:00.000Z', rowVersion: 'AAAAAAAAF10=' },
  { id: 5, name: 'For the board', kind: 'report', subject: 'Monthly', body: { subject: 'Monthly', blocks: [], style: {} }, isDefault: false, isActive: true, createdAt: '2026-10-01T00:00:00.000Z', rowVersion: 'AAAAAAAAF20=' },
  // Another kind entirely: a report cannot go out in an invoice's design.
  { id: 6, name: 'Invoice', kind: 'invoice', subject: 'Your invoice', body: { subject: 'Your invoice', blocks: [], style: {} }, isDefault: true, isActive: true, createdAt: '2026-10-01T00:00:00.000Z', rowVersion: 'AAAAAAAAF30=' },
];

const catalog = () => mswHttp.get(apiPath('/reports'), () => ok(CATALOG));
const designs = () => mswHttp.get(apiPath('/email-templates'), () => ok(DESIGNS));

function open(schedules: ReportScheduleDto[] = []) {
  server.use(catalog(), designs(), mswHttp.get(apiPath('/report-schedules'), () => ok(schedules)));
  renderRoutes([{ path: '/reports/schedules', element: <ReportSchedulesPage /> }], {
    initialEntries: ['/reports/schedules'],
    auth: fakeAuth(makeUser({ email: 'me@example.com', permissions: [P.Report.Export, P.Report.Clinical] })),
  });
}

describe('scheduled reports', () => {
  it('says when each one goes, to whom, and when it last went', async () => {
    open([NIGHTLY]);

    expect(await screen.findByRole('button', { name: 'Nightly takings' })).toBeInTheDocument();
    expect(screen.getByText('Sales by day')).toBeInTheDocument();
    expect(screen.getByText(/^Every day at\s21:00$/)).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /history of Nightly takings/ })).toBeInTheDocument();
  });

  it('pauses one from its row, sending everything else as it was', async () => {
    const sent: SaveReportScheduleRequest[] = [];
    server.use(
      mswHttp.put(apiPath('/report-schedules/3'), async ({ request }) => {
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok({ ...NIGHTLY, isActive: false });
      }),
    );
    const user = userEvent.setup();
    open([NIGHTLY]);

    await user.click(await screen.findByRole('button', { name: 'Actions for Nightly takings' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Pause' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      name: 'Nightly takings',
      reportId: 'sales-daily',
      cadence: 'daily',
      timeOfDay: '21:00:00',
      dayOfWeek: 'monday',
      dayOfMonth: 1,
      arguments: {},
      datePreset: 'yesterday',
      recipients: ['owner@example.com'],
      cc: [],
      bcc: [],
      separateCopies: false,
      emailTemplateId: null,
      attachFile: true,
      isActive: false,
      rowVersion: 'AAAAAAAAF00=',
    });
  });

  it('says so when somebody else changed it first, and loads what they saved', async () => {
    let current = NIGHTLY;
    open([NIGHTLY]);
    server.use(
      mswHttp.get(apiPath('/report-schedules'), () => ok([current])),
      mswHttp.put(apiPath('/report-schedules/3'), () =>
        fail(409, 'CONCURRENCY_CONFLICT', 'This record was changed by someone else.'),
      ),
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Nightly takings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit schedule' });
    expect(within(dialog).getByText('Nightly takings')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), ' and more');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Somebody else changed this meanwhile');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Nightly takings and more');

    current = { ...NIGHTLY, name: 'Evening takings', rowVersion: 'AAAAAAAAF10=' };
    await user.click(within(notice).getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveValue('Evening takings'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Closed, it hands the keyboard back to the row it was opened from.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Evening takings' })).toHaveFocus();
  });

  it('says which schedule was paused, and when somebody else changed it first', async () => {
    let refused = true;
    const sent: SaveReportScheduleRequest[] = [];
    open([NIGHTLY]);
    server.use(
      mswHttp.put(apiPath('/report-schedules/3'), async ({ request }) => {
        if (refused) return fail(409, 'CONCURRENCY_CONFLICT', 'This record was changed by someone else.');
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok({ ...NIGHTLY, isActive: false });
      }),
    );
    const user = userEvent.setup();
    const pause = async () => {
      await user.click(await screen.findByRole('button', { name: 'Actions for Nightly takings' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Pause' }));
    };

    await pause();
    // A message is on the screen and in the live region that reads it out.
    expect(await screen.findAllByText(/Somebody else changed this schedule meanwhile/)).not.toHaveLength(0);

    refused = false;
    await pause();
    expect(await screen.findAllByText('“Nightly takings” is paused.')).not.toHaveLength(0);
    expect(sent).toMatchObject([{ isActive: false, timeOfDay: '21:00:00', rowVersion: 'AAAAAAAAF00=' }]);
  });

  it('sends the day, the time and the stretch of days it covers', async () => {
    const sent: SaveReportScheduleRequest[] = [];
    server.use(
      mswHttp.post(apiPath('/report-schedules'), async ({ request }) => {
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok(NIGHTLY);
      }),
    );
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: 'Schedule a report' }));
    await user.type(await screen.findByLabelText(/^Name/), 'Monday morning');

    await user.click(screen.getByLabelText(/^Report/));
    await user.click(await screen.findByRole('option', { name: 'Sales by day' }));
    // The report's own name is offered only while nobody has typed one.
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Monday morning');

    await user.click(screen.getByLabelText('How often'));
    await user.click(await screen.findByRole('option', { name: 'Every week' }));

    // A weekly schedule asks which day; a daily one does not.
    await user.click(await screen.findByLabelText('Day'));
    await user.click(await screen.findByRole('option', { name: 'Monday' }));

    // The report asks for dates, so the schedule says which stretch — not two fixed days.
    await user.click(screen.getByLabelText(/Dates covered/));
    await user.click(await screen.findByRole('option', { name: 'The last seven days' }));

    await user.type(screen.getByLabelText(/Send to/), 'owner@example.com, accounts@example.com');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Schedule a report' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0]!;
    expect(body.reportId).toBe('sales-daily');
    expect(body.cadence).toBe('weekly');
    expect(body.dayOfWeek).toBe('monday');
    expect(body.datePreset).toBe('week');
    // Typed as one line, sent as addresses.
    expect(body.recipients).toEqual(['owner@example.com', 'accounts@example.com']);
    expect(body.timeOfDay).toBe('21:00:00');
  });

  it('asks for a time at its field, and saves with one press once it is typed', async () => {
    const sent: SaveReportScheduleRequest[] = [];
    server.use(
      mswHttp.put(apiPath('/report-schedules/3'), async ({ request }) => {
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok(NIGHTLY);
      }),
    );
    const user = userEvent.setup();
    open([NIGHTLY]);
    await user.click(await screen.findByText('Nightly takings', {}, { timeout: 5000 }));
    const dialog = await screen.findByRole('dialog');
    const time = await within(dialog).findByRole('combobox', { name: /^Time/ });
    const save = within(dialog).getByRole('button', { name: 'Save changes' });
    await user.clear(time);
    await user.tab();
    await user.click(save);
    expect(time).toBeInvalid();
    expect(time).toHaveFocus();
    expect(sent).toHaveLength(0);

    await user.keyboard('830pm');
    await user.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.timeOfDay).toBe('20:30:00');
  });

  it('sends the copied-in addresses and the design it should go out in', async () => {
    const sent: SaveReportScheduleRequest[] = [];
    server.use(
      mswHttp.post(apiPath('/report-schedules'), async ({ request }) => {
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok(NIGHTLY);
      }),
    );
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: 'Schedule a report' }));
    await user.type(await screen.findByLabelText(/^Name/), 'Nightly takings');
    await user.click(screen.getByLabelText(/^Report/));
    await user.click(await screen.findByRole('option', { name: 'Sales by day' }));

    await user.type(screen.getByLabelText(/Send to/), 'owner@example.com, manager@example.com');
    await user.click(screen.getByRole('button', { name: 'Add CC or BCC' }));
    await user.type(screen.getByLabelText('CC'), 'accounts@example.com');
    await user.type(screen.getByLabelText('BCC'), 'audit@example.com');

    // Only the designs a report may use, and only the ones still switched on.
    await user.click(screen.getByLabelText(/Email design/));
    expect(screen.queryByRole('option', { name: 'Invoice' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'For the board' }));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Schedule a report' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.recipients).toEqual(['owner@example.com', 'manager@example.com']);
    expect(sent[0]!.cc).toEqual(['accounts@example.com']);
    expect(sent[0]!.bcc).toEqual(['audit@example.com']);
    expect(sent[0]!.separateCopies).toBe(false);
    expect(sent[0]!.emailTemplateId).toBe(5);
  });

  it('drops CC and BCC when each person is to get their own copy', async () => {
    const sent: SaveReportScheduleRequest[] = [];
    server.use(
      mswHttp.post(apiPath('/report-schedules'), async ({ request }) => {
        sent.push((await request.json()) as SaveReportScheduleRequest);
        return ok(NIGHTLY);
      }),
    );
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: 'Schedule a report' }));
    await user.type(await screen.findByLabelText(/^Name/), 'A copy each');
    await user.click(screen.getByLabelText(/^Report/));
    await user.click(await screen.findByRole('option', { name: 'Sales by day' }));
    await user.type(screen.getByLabelText(/Send to/), 'owner@example.com, manager@example.com');

    await user.click(screen.getByRole('button', { name: 'Add CC or BCC' }));
    await user.type(screen.getByLabelText('CC'), 'accounts@example.com');
    await user.click(screen.getByRole('checkbox', { name: /A separate copy for each person/ }));

    // There is nobody to copy in when nobody sees the others, so the fields are gone.
    expect(screen.queryByRole('button', { name: 'Add CC or BCC' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('CC')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('BCC')).not.toBeInTheDocument();

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Schedule a report' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.separateCopies).toBe(true);
    expect(sent[0]!.cc).toEqual([]);
    expect(sent[0]!.bcc).toEqual([]);
  });

  it('sends one now, once it has been asked', async () => {
    const runs: unknown[] = [];
    server.use(
      mswHttp.post(apiPath('/report-schedules/3/run'), async ({ request }) => {
        runs.push(await request.json());
        return ok({ id: 9, runAtUtc: '2026-10-09T05:00:00.000Z', result: 'sent', rows: 12, recipients: ['owner@example.com'], detail: null, isTest: false });
      }),
    );
    const user = userEvent.setup();
    open([NIGHTLY]);

    await user.click(await screen.findByRole('button', { name: 'Send now' }));
    // It really sends, so it asks first and says how many people are about to get it.
    const asked = await screen.findByRole('alertdialog');
    expect(await screen.findByText(/goes to 1 address straight away/)).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Send now' }));

    await waitFor(() => expect(runs).toHaveLength(1));
    expect(runs[0]).toEqual({ test: false });
  });

  it('sends a test to one address, offering the signed-in person their own', async () => {
    const runs: unknown[] = [];
    server.use(
      mswHttp.post(apiPath('/report-schedules/3/run'), async ({ request }) => {
        runs.push(await request.json());
        return ok({ id: 10, runAtUtc: '2026-10-09T05:00:00.000Z', result: 'empty', rows: 0, recipients: ['me@example.com'], detail: null, isTest: true });
      }),
    );
    const user = userEvent.setup();
    open([NIGHTLY]);

    await user.click(await screen.findByRole('button', { name: 'Actions for Nightly takings' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Send a test' }));
    expect(await screen.findByLabelText(/Send the test to/)).toHaveValue('me@example.com');
    await user.click(screen.getByRole('button', { name: 'Send the test' }));

    await waitFor(() => expect(runs).toHaveLength(1));
    expect(runs[0]).toEqual({ test: true, to: 'me@example.com' });
  });

  it('shows what became of each run, including the ones that did not go', async () => {
    server.use(
      mswHttp.get(apiPath('/report-schedules/3/deliveries'), () =>
        ok([
          { id: 3, runAtUtc: '2026-10-07T21:00:00.000Z', result: 'sent', rows: 12, recipients: ['me@example.com'], detail: null, isTest: true },
          { id: 2, runAtUtc: '2026-10-07T20:00:00.000Z', result: 'failed', rows: 12, recipients: ['owner@example.com'], detail: 'owner@example.com: smtp.example.com refused the message', isTest: false },
          { id: 1, runAtUtc: '2026-10-06T20:00:00.000Z', result: 'sent', rows: 14, recipients: ['owner@example.com'], detail: null, isTest: false },
        ]),
      ),
    );
    const user = userEvent.setup();
    open([NIGHTLY]);

    await user.click(await screen.findByRole('button', { name: /history of Nightly takings/ }));

    const history = await screen.findByRole('dialog');
    expect(await within(history).findByText('Did not send')).toBeInTheDocument();
    expect(within(history).getAllByText('Sent')).toHaveLength(2);
    expect(within(history).getByText(/refused the message/)).toBeInTheDocument();
    // The one somebody sent themselves is marked, so nobody counts it as the evening's post.
    expect(within(history).getByText('Test')).toBeInTheDocument();
  });

  it('says that a schedule runs as whoever made it', async () => {
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: 'Schedule a report' }));
    expect(await screen.findByText(/runs with your permissions/)).toBeInTheDocument();
  });
});
