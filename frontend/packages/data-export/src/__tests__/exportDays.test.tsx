import React from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GridAdapterProvider, type GridAdapters } from '@medicore/data-grid';
import ExportModal, { type ExportFilter } from '../ExportModal';
import { ExportNotificationProvider } from '../ExportNotification';
import { defaultRange, passesFilters } from '../filterRows';
import { exportToExcelWithColumns } from '../formats/excel';

/**
 * The days of the export dialog are the reader's own. East of London
 * `toISOString()` gave the day before the one that was picked, and before five
 * in the morning the day before today.
 */

vi.mock('../formats/excel', async (original) => ({
  ...(await original<typeof import('../formats/excel')>()),
  exportToExcelWithColumns: vi.fn<typeof exportToExcelWithColumns>(),
}));

const zone = process.env.TZ;
const setZone = (name: string | undefined) => {
  if (name === undefined) delete process.env.TZ;
  else process.env.TZ = name;
};
beforeAll(() => setZone('Asia/Karachi'));
afterAll(() => setZone(zone));

const registered: ExportFilter = { type: 'dateRange', field: 'at', label: 'Registered' };
const march = { at_from: '2026-03-04', at_to: '2026-03-10' };

describe('the days of an export', () => {
  afterEach(() => {
    vi.useRealTimers();
    setZone('Asia/Karachi');
  });

  it('starts_with_the_last_seven_days_as_the_wall_calendar_has_them', () => {
    expect(new Date(2026, 2, 4).getTimezoneOffset()).toBe(-300);
    vi.useFakeTimers({ now: new Date(2026, 2, 11, 2, 30) });
    expect(defaultRange(registered)).toEqual({ from: '2026-03-04', to: '2026-03-11' });
    expect(defaultRange({ ...registered, defaultFrom: '2026-01-01' }).from).toBe('2026-01-01');
  });

  it.each(['Asia/Karachi', 'America/New_York', 'UTC'])('takes_both_days_whole_in %s', (name) => {
    setZone(name);
    const isIn = (at: unknown) => passesFilters({ at }, [registered], march);
    expect(isIn(new Date(2026, 2, 3, 23, 59).toISOString())).toBe(false);
    expect(isIn(new Date(2026, 2, 4, 0, 0).toISOString())).toBe(true);
    expect(isIn(new Date(2026, 2, 10, 23, 59, 59).toISOString())).toBe(true);
    expect(isIn(new Date(2026, 2, 11, 0, 0).toISOString())).toBe(false);
    // A day without a time is that day in every zone.
    expect(['2026-03-03', '2026-03-04', '2026-03-10', '2026-03-11'].map(isIn)).toEqual([false, true, true, false]);
  });

  it('keeps_a_row_that_has_no_such_date', () => {
    for (const at of [undefined, null, '', 'n/a']) {
      expect(passesFilters({ at }, [registered], march)).toBe(true);
    }
  });

  it('exports_the_day_that_was_picked', async () => {
    const fetchData = vi.fn<(from?: string, to?: string) => Promise<any[]>>(async () => [
      { at: new Date(2026, 2, 5, 1, 0).toISOString() },
      { at: new Date(2026, 2, 6, 1, 0).toISOString() },
    ]);
    const user = userEvent.setup();
    render(
      <GridAdapterProvider adapters={{ i18n: { t: (key: string) => key } } as unknown as GridAdapters}>
        <ExportNotificationProvider>
          <ExportModal
            isOpen
            onClose={() => {}}
            columns={[{ field: 'at', headerName: 'Registered', width: 100 }]}
            fetchData={fetchData}
            filters={[{ ...registered, defaultFrom: '2026-03-01', defaultTo: '2026-03-10' }]}
          />
        </ExportNotificationProvider>
      </GridAdapterProvider>,
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByPlaceholderText('From date'));
    await user.click(document.querySelector<HTMLElement>('.flatpickr-calendar.open [aria-label="March 6, 2026"]')!);
    expect(within(dialog).getByPlaceholderText('From date')).toHaveValue('2026-03-06');

    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exportToExcelWithColumns).toHaveBeenCalled());
    expect(fetchData.mock.calls[0].slice(0, 2)).toEqual(['2026-03-06', '2026-03-10']);
    expect(vi.mocked(exportToExcelWithColumns).mock.calls[0][0]).toHaveLength(1);
  });
});
