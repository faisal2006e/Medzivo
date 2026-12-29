import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import {
  DEFAULT_MAX_EXPORT_ROWS,
  buildExportRequestPayload,
  exportWindow,
  isExportTruncated,
  resolveMaxExportRows,
} from '../request/buildRequest';
import { getGridExportFetcher } from '../registry/gridExportRegistry';
import { writeFiltersToSearch } from '../url/filterParams';
import type { Column } from '../types/grid';
import { createFakeAdapters, envelope, listed, renderWithAdapters } from '../test/fakeAdapters';

describe('G-1 export-all requests (unit)', () => {
  it('G_01_the_export_window_is_the_export_cap_with_the_export_flag', () => {
    expect(exportWindow(50_000)).toEqual({ startRow: 0, endRow: 50_000, export: true });
  });

  it('G_01_max_export_rows_comes_from_the_access_response_default_50000', () => {
    expect(resolveMaxExportRows({ maxExportRows: 2_500 })).toBe(2_500);
    expect(resolveMaxExportRows(null)).toBe(DEFAULT_MAX_EXPORT_ROWS);
    expect(resolveMaxExportRows({})).toBe(50_000);
    expect(resolveMaxExportRows({ maxExportRows: 0 })).toBe(50_000);
  });

  it('G_01_nothing_can_widen_the_window_or_drop_the_flag', () => {
    const payload = buildExportRequestPayload(
      { filters: [], additionalParams: { endRow: 1_000_000, export: false, locationId: 3 } },
      1_000,
    );
    expect(payload).toMatchObject({ startRow: 0, endRow: 1_000, export: true, locationId: 3 });
  });

  it('G_01_truncation_is_detected_from_recordsFiltered', () => {
    expect(isExportTruncated(50_001, 50_000)).toBe(true);
    expect(isExportTruncated(50_000, 50_000)).toBe(false);
    expect(isExportTruncated(undefined, 50_000)).toBe(false);
  });
});

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

describe('G-1 export-all requests (component, through the WEB-319 registry)', () => {
  it('G_01_export_all_asks_for_maxExportRows_with_export_true_and_warns_when_capped', async () => {
    window.history.replaceState(
      null,
      '',
      `/?${writeFiltersToSearch('', 'products', { name: { conditions: [{ id: '1', operator: 'contains', value: 'cola' }], logic: 'AND' } }, ['name'])}`,
    );
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'Cola' }],
      access: { columns: [listed('id'), listed('name')], maxExportRows: 3 },
    });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" leanPayload />,
      fake.adapters,
    );
    await screen.findByText('Cola');

    fake.http.mockResolvedValueOnce(envelope([{ id: 1 }, { id: 2 }, { id: 3 }], { recordsFiltered: 10 }));
    let rows: unknown[] = [];
    await act(async () => {
      rows = await getGridExportFetcher('products')!(undefined, undefined, ['name']);
    });

    expect(rows).toHaveLength(3);
    const exportRequest = fake.http.mock.calls[fake.http.mock.calls.length - 1][0];
    expect(exportRequest.params).toMatchObject({ startRow: 0, endRow: 3, export: true, columns: 'name' });
    // WEB-319: the export carries the grid's live filters.
    expect(JSON.parse(String(exportRequest.params?.filters))).toEqual([
      { col: 'name', type: 'contains', value: 'cola', operatorType: 'and' },
    ]);
    // The user is told the file is not everything the filters match.
    expect(fake.toast).toHaveBeenCalledWith('Only the first 3 rows were exported.', 'warning');
  });

  it('G_01_without_a_stated_cap_the_export_asks_for_50000_rows_never_1000000', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }], access: { columns: [listed('id'), listed('name')] } });
    renderWithAdapters(
      <ServerGrid gridId="suppliers" columns={columns} serverSide apiUrl="/api/suppliers" />,
      fake.adapters,
    );
    await screen.findByText('A');
    await act(async () => {
      await getGridExportFetcher('suppliers')!();
    });
    const exportRequest = fake.http.mock.calls[fake.http.mock.calls.length - 1][0];
    expect(exportRequest.params.endRow).toBe(50_000);
    expect(exportRequest.params.export).toBe(true);
    await waitFor(() => expect(fake.toast).not.toHaveBeenCalledWith(expect.stringMatching(/Only the first/), 'warning'));
  });

  it('G_01_the_export_also_asks_for_the_fields_the_shown_columns_are_written_from', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'Cola' }], access: { columns: [listed('id'), listed('name')] } });
    renderWithAdapters(
      <ServerGrid gridId="vitals" columns={columns} serverSide apiUrl="/api/vitals" leanPayload requiredFields={['id']} />,
      fake.adapters,
    );
    await screen.findByText('Cola');
    await act(async () => {
      await getGridExportFetcher('vitals')!(undefined, undefined, ['name']);
    });
    const request = fake.http.mock.calls[fake.http.mock.calls.length - 1][0];
    expect(String(request.params?.columns).split(',').sort()).toEqual(['id', 'name']);
  });
});
