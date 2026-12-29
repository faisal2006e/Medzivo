import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { GridAdapterProvider } from '../adapters/GridAdapterProvider';
import { applyColumnAccess, mergeColumnMeta } from '../access/columnAccess';
import { createColumnAccessStore } from '../access/columnAccessStore';
import { useColumnAccessFilter } from '../settings/useColumnAccessFilter';
import { useGridSettings } from '../settings/useGridSettings';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
  { field: 'costPrice', headerName: 'Cost', width: 100, dataType: 'number', sortable: true, filterable: true },
];

// The receptionist may see id and name (name is hidden by their own choice); the
// cost column is permission-restricted, so the server does not list it.
const cashierAccess = { columns: [listed('id'), listed('name', { allowedToView: false })] };

describe('G-2 permission-restricted columns (unit)', () => {
  it('G_02_columns_absent_from_the_access_response_are_removed', () => {
    const result = applyColumnAccess(columns, { gridId: 'products', ...cashierAccess });
    expect(result.map((c) => c.field)).toEqual(['id', 'name']);
  });

  it('G_02_a_user_hidden_column_is_kept_and_a_synthetic_column_is_never_stripped', () => {
    const withActions: Column[] = [...columns, { field: 'actions', headerName: 'Actions', width: 100, dataType: 'actions' }];
    const result = applyColumnAccess(withActions, { gridId: 'products', ...cashierAccess });
    expect(result.map((c) => c.field)).toEqual(['id', 'name', 'actions']);
  });

  it('G_02_no_response_leaves_the_columns_untouched', () => {
    expect(applyColumnAccess(columns, null)).toBe(columns);
  });

  it('G_02_a_legacy_isTenantRestricted_item_counts_as_absent', () => {
    const result = applyColumnAccess(columns, {
      gridId: 'products',
      columns: [listed('id'), listed('name'), listed('costPrice', { isTenantRestricted: true })],
    });
    expect(result.map((c) => c.field)).toEqual(['id', 'name']);
  });

  it('G_02_server_metadata_is_merged_and_false_always_wins', () => {
    const merged = mergeColumnMeta(
      { field: 'sku', headerName: 'SKU', width: 90, sortable: true } as Column,
      listed('sku', { sortable: false, filterable: true, dataType: 'uuid', exportable: false }),
    );
    expect(merged).toMatchObject({ sortable: false, filterable: true, dataType: 'uuid', exportable: false });
  });

  it('G_02_useColumnAccessFilter_strips_absent_columns_and_caches_per_gridId_only', async () => {
    const fake = createFakeAdapters({ access: cashierAccess });
    localStorage.setItem('userData', JSON.stringify({ customerId: 'someone-else' }));
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <GridAdapterProvider adapters={fake.adapters}>{children}</GridAdapterProvider>
    );
    const { result } = renderHook(() => useColumnAccessFilter('products', columns), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.filteredColumns.map((c) => c.field)).toEqual(['id', 'name']);
    // No BackOffice customer-keyed localStorage cache any more.
    expect(Object.keys(localStorage).filter((k) => k.startsWith('gridColAccess::'))).toEqual([]);
    localStorage.clear();
  });

  it('G_02_consumers_of_one_grid_share_one_access_request', async () => {
    const fake = createFakeAdapters({ access: cashierAccess });
    const store = createColumnAccessStore(fake.adapters.columnAccess);
    await Promise.all([store.load('products'), store.load('products'), store.load('products')]);
    expect(fake.getMine).toHaveBeenCalledTimes(1);
    expect(store.peek('products')?.columns).toHaveLength(2);
  });
});

/** The page as the host builds it: saved settings feed the grid (ResourceListPage). */
function ProductsPage({ columnChooser = true }: { columnChooser?: boolean }) {
  const settings = useGridSettings('products', columns);
  return (
    <ServerGrid
      gridId="products"
      columns={settings.columns}
      columnsReady={settings.columnsReady}
      leanPayload
      requiredFields={REQUIRED}
      serverSide
      apiUrl="/api/products"
      pagination
      columnChooser={columnChooser}
      onColumnsChange={settings.updateColumns}
      onColumnVisibilityChange={settings.updateColumnVisibility}
    />
  );
}
const REQUIRED = ['id', 'costPrice'];

describe('G-2 permission-restricted columns (component)', () => {
  it('G_02_a_restricted_column_is_not_rendered_requested_or_offered_in_the_chooser', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'Cola 330ml' }],
      access: cashierAccess,
    });
    renderWithAdapters(<ProductsPage />, fake.adapters);

    // The table renders, without the restricted column's header.
    expect(await screen.findByText('ID')).toBeInTheDocument();
    expect(screen.queryByText('Cost')).not.toBeInTheDocument();
    // The user-hidden column is not in the table either…
    expect(screen.queryByText('Name')).not.toBeInTheDocument();

    // …and the request never asks for the restricted column (not even as a
    // required field — the server would reject it).
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(requestParams(fake.http, 0).columns).toBe('id');
    // One access request for the whole page (settings + grid share it).
    expect(fake.getMine).toHaveBeenCalledTimes(1);

    // The column chooser: the user-hidden column is there, unticked; the
    // restricted one is not there at all.
    fireEvent.contextMenu(screen.getByText('ID'));
    fireEvent.click(await screen.findByText('Choose columns'));
    const heading = await screen.findByRole('heading', { name: 'Choose columns' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    const nameRow = modal.querySelector('[data-chooser-field="name"]') as HTMLElement;
    const idRow = modal.querySelector('[data-chooser-field="id"]') as HTMLElement;
    expect(nameRow).not.toBeNull();
    expect(within(nameRow).getByRole('checkbox')).not.toBeChecked();
    expect(within(idRow).getByRole('checkbox')).toBeChecked();
    expect(modal.querySelector('[data-chooser-field="costPrice"]')).toBeNull();
    expect(within(modal).queryByText('Cost')).not.toBeInTheDocument();
  });

  it('G_02_the_grid_strips_restricted_columns_even_when_the_host_passes_them', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'Cola 330ml' }],
      access: { columns: [listed('id'), listed('name')] },
    });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination />,
      fake.adapters,
    );
    expect(await screen.findByText('Cola 330ml')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.queryByText('Cost')).not.toBeInTheDocument();
  });

  it('G_02_server_filterable_false_removes_the_filter_affordance', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'Cola 330ml' }],
      access: { columns: [listed('id'), listed('name', { filterable: false })] },
    });
    const { container } = renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" headerSearch />,
      fake.adapters,
    );
    expect(await screen.findByText('Cola 330ml')).toBeInTheDocument();
    // The header search row: a box under ID, none under Name.
    const searchCells = Array.from(container.querySelectorAll('tr.header-search-row th.header-search-cell'));
    expect(searchCells).toHaveLength(2);
    expect(searchCells[0].querySelector('input')).not.toBeNull();
    expect(searchCells[1].querySelector('input')).toBeNull();
    expect(searchCells[1].querySelector('.header-search-disabled')).not.toBeNull();
    // The column menu offers "Filter" for ID but not for Name.
    fireEvent.contextMenu(screen.getByText('ID'));
    expect(await screen.findByText('Filter')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.body);
    fireEvent.contextMenu(screen.getByText('Name'));
    await waitFor(() => expect(screen.getAllByText('Choose columns')).toHaveLength(1));
    expect(screen.queryByText('Filter')).not.toBeInTheDocument();
  });

  it('G_02_the_grid_waits_for_the_access_response_before_its_first_request', async () => {
    let release!: () => void;
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }], access: cashierAccess });
    const original = fake.getMine.getMockImplementation()!;
    fake.getMine.mockImplementation(
      (gridId: string) => new Promise((resolve) => (release = () => resolve(original(gridId)))),
    );
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" />,
      fake.adapters,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.http).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(1));
  });
});
