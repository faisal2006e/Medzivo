import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { filterParamKey, readFiltersFromSearch, syncFiltersInSearch, writeFiltersToSearch } from '../url/filterParams';
import type { Column, FilterConfig } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const nameFilter = (value: string): FilterConfig => ({
  name: { conditions: [{ id: '1', operator: 'contains', value }], logic: 'AND' },
});

describe('G-5 URL filter keys (unit)', () => {
  it('G_05_keys_are_namespaced_per_grid', () => {
    expect(filterParamKey('products', 'name')).toBe('filter_products_name');
    const search = writeFiltersToSearch('', 'products', nameFilter('cola'), ['name']);
    expect(new URLSearchParams(search).has('filter_products_name')).toBe(true);
    expect(new URLSearchParams(search).has('filter_name')).toBe(false);
  });

  it('G_05_values_are_encoded_exactly_once', () => {
    const search = writeFiltersToSearch('', 'products', nameFilter('50% off & more'), ['name']);
    const raw = new URLSearchParams(search).get('filter_products_name')!;
    // One decode (URLSearchParams) yields the JSON — no %25-style double encoding.
    expect(JSON.parse(raw)).toEqual({
      conditions: [{ id: '1', operator: 'contains', value: '50% off & more' }],
      logic: 'AND',
    });
    expect(search).not.toMatch(/%25[0-9A-F]{2}/i);
    expect(readFiltersFromSearch(search, 'products', ['name'])).toEqual(nameFilter('50% off & more'));
  });

  it('G_05_clearing_one_grid_leaves_other_grids_and_other_params_alone', () => {
    let search = 'tab=2';
    search = writeFiltersToSearch(search, 'products', nameFilter('cola'), ['name']);
    search = writeFiltersToSearch(search, 'suppliers', nameFilter('acme'), ['name']);
    const cleared = writeFiltersToSearch(search, 'products', {}, ['name', 'id']);
    const params = new URLSearchParams(cleared);
    expect(params.has('filter_products_name')).toBe(false);
    expect(params.has('filter_suppliers_name')).toBe(true);
    expect(params.get('tab')).toBe('2');
  });

  it('G_05_a_grid_reads_only_its_own_keys', () => {
    const search = writeFiltersToSearch('', 'suppliers', nameFilter('acme'), ['name']);
    expect(readFiltersFromSearch(search, 'products', ['name'])).toEqual({});
  });

  it('G_05_nothing_is_rewritten_when_this_grid_has_nothing_to_change', () => {
    expect(syncFiltersInSearch('q=a%20b&filter_suppliers_name=x', 'products', {}, ['name'])).toBeNull();
  });
});

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

describe('G-5 two grids on one page (component)', () => {
  it('G_05_clear_all_on_one_grid_keeps_the_other_grids_url_filters', async () => {
    let search = writeFiltersToSearch('', 'products', nameFilter('cola'), ['name']);
    search = writeFiltersToSearch(search, 'suppliers', nameFilter('acme'), ['name']);
    window.history.replaceState({ idx: 3, key: 'router' }, '', `/list?${search}`);

    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'Cola' }], access: { columns: [listed('id'), listed('name')] } });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination />,
      fake.adapters,
    );

    // The products grid applied ITS filter, not the suppliers grid's.
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(JSON.parse(requestParams(fake.http, 0).filters)).toEqual([
      { col: 'name', type: 'contains', value: 'cola', operatorType: 'and' },
    ]);

    fireEvent.click(await screen.findByTitle('Clear all grouping and filters'));

    await waitFor(() => expect(new URLSearchParams(window.location.search).has('filter_products_name')).toBe(false));
    expect(new URLSearchParams(window.location.search).get('filter_suppliers_name')).not.toBeNull();
    // The router's own history state survives the URL write.
    expect(window.history.state).toEqual({ idx: 3, key: 'router' });
  });
});
