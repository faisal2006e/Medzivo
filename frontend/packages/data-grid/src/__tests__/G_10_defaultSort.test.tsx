import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { GridAdapterProvider } from '../adapters/GridAdapterProvider';
import { buildRequestPayload } from '../request/buildRequest';
import { resolveEffectiveSort } from '../request/sort';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

describe('G-10 no hard-coded default sort (unit)', () => {
  it('G_10_a_request_without_a_sort_carries_no_sortColumn', () => {
    const payload = buildRequestPayload({ startRow: 0, endRow: 50, sort: null, filters: [] });
    expect(payload).not.toHaveProperty('sortColumn');
    expect(payload).not.toHaveProperty('sortDirection');
  });

  it('G_10_the_access_response_default_sort_is_used_when_nothing_else_set_one', () => {
    expect(
      resolveEffectiveSort({
        sort: null,
        userTouched: false,
        accessDefault: { column: 'fullName', direction: 'asc' },
        listedFields: new Set(['fullName']),
      }),
    ).toEqual({ field: 'fullName', direction: 'asc' });
  });

  it('G_10_a_url_or_host_sort_wins_over_the_default', () => {
    expect(
      resolveEffectiveSort({
        sort: { field: 'createdAt', direction: 'desc' },
        userTouched: false,
        accessDefault: { column: 'fullName', direction: 'asc' },
        listedFields: new Set(['fullName', 'createdAt']),
      }),
    ).toEqual({ field: 'createdAt', direction: 'desc' });
  });

  it('G_10_a_sort_the_server_would_reject_is_never_sent', () => {
    // Restricted (not listed) or `sortable: false`: fall back to the default…
    expect(
      resolveEffectiveSort({
        sort: { field: 'id', direction: 'asc' },
        userTouched: false,
        accessDefault: { column: 'name', direction: 'asc' },
        listedFields: new Set(['id', 'name']),
        unsortableFields: new Set(['id']),
      }),
    ).toEqual({ field: 'name', direction: 'asc' });
    // …and to nothing at all when the default is not allowed either.
    expect(
      resolveEffectiveSort({
        sort: null,
        userTouched: false,
        accessDefault: { column: 'costPrice', direction: 'asc' },
        listedFields: new Set(['name']),
      }),
    ).toBeNull();
  });

  it('G_10_after_the_user_clears_the_sort_nothing_is_sent', () => {
    expect(
      resolveEffectiveSort({
        sort: null,
        userTouched: true,
        accessDefault: { column: 'name', direction: 'asc' },
        listedFields: null,
      }),
    ).toBeNull();
  });
});

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

const NOW = { when: 'now' };
const PAST = { when: 'past' };

describe('G-10 no hard-coded default sort (component)', () => {
  it('G_10_without_any_sort_the_first_request_has_no_sortColumn', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }] });
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(requestParams(fake.http, 0)).not.toHaveProperty('sortColumn');
    expect(requestParams(fake.http, 0)).not.toHaveProperty('sortDirection');
  });

  it('G_10_the_grid_definitions_default_sort_is_shown_and_sent', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'A' }],
      access: { columns: [listed('id'), listed('name')], defaultSort: { column: 'name', direction: 'desc' } },
    });
    const { container } = renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" />,
      fake.adapters,
    );
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    // Exactly one request, already carrying the default — no second request
    // once the access response arrives.
    expect(fake.http).toHaveBeenCalledTimes(1);
    expect(requestParams(fake.http, 0)).toMatchObject({ sortColumn: 'name', sortDirection: 'desc' });
    await screen.findByText('A');
    const nameHeader = container.querySelector('th[data-field="name"]')!;
    expect(nameHeader.querySelector('[aria-label="Sorted descending"]')).not.toBeNull();
  });

  it('G_10_a_sort_of_the_hosts_own_stands_in_for_the_default_and_follows_what_it_asks_for', async () => {
    const fake = createFakeAdapters({
      rows: [
        { id: 1, name: 'A' },
        { id: 2, name: 'B' },
      ],
      access: { columns: [listed('id'), listed('name')], defaultSort: { column: 'name', direction: 'asc' } },
    });
    const list = (past: boolean) => (
      <ServerGrid
        gridId="products"
        columns={columns}
        serverSide
        apiUrl="/api/products"
        additionalParams={past ? PAST : NOW}
        {...(past ? { unsorted: { column: 'name', direction: 'desc' as const } } : {})}
      />
    );
    // In one provider throughout, so that the same grid is asked for something else.
    const { rerender, container } = renderWithAdapters(list(false), fake.adapters);
    await screen.findByText('A');
    const names = () => screen.getAllByText(/^[AB]$/).map((cell) => cell.textContent);
    const arrow = () => container.querySelector('th[data-field="name"] [aria-label^="Sorted"]')?.getAttribute('aria-label');
    expect([names(), arrow()]).toEqual([['A', 'B'], 'Sorted ascending']);
    expect(requestParams(fake.http, 0)).toMatchObject({ sortColumn: 'name', sortDirection: 'asc' });
    rerender(<GridAdapterProvider adapters={fake.adapters}>{list(true)}</GridAdapterProvider>);
    await waitFor(() => {
      const last = requestParams(fake.http, fake.http.mock.calls.length - 1);
      expect(last).toMatchObject({ when: 'past', sortColumn: 'name', sortDirection: 'desc' });
    });
    // What is on the page follows: the rows stand in the order that was asked for, and the arrow says so.
    await waitFor(() => expect([names(), arrow()]).toEqual([['B', 'A'], 'Sorted descending']));
    rerender(<GridAdapterProvider adapters={fake.adapters}>{list(false)}</GridAdapterProvider>);
    await waitFor(() => expect([names(), arrow()]).toEqual([['A', 'B'], 'Sorted ascending']));
  });

  it('G_10_a_column_the_server_will_not_sort_is_never_the_sort_and_offers_no_sort', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'A' }],
      access: { columns: [listed('id', { sortable: false }), listed('name')] },
    });
    const { container } = renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" defaultSortColumn="id" />,
      fake.adapters,
    );
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(requestParams(fake.http, 0)).not.toHaveProperty('sortColumn');
    await screen.findByText('A');
    expect(container.querySelector('th[data-field="id"] .sort-icon')).toBeNull();
    fireEvent.contextMenu(screen.getByText('ID'));
    await screen.findByText('Choose columns');
    expect(screen.queryByText('Sort ascending')).not.toBeInTheDocument();
  });

  it('G_10_clear_sort_from_the_menu_sends_no_sortColumn', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'A' }] });
    renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" defaultSortColumn="name" />,
      fake.adapters,
    );
    await screen.findByText('A');
    expect(requestParams(fake.http, 0)).toMatchObject({ sortColumn: 'name', sortDirection: 'asc' });
    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Clear sort'));
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(2), { timeout: 4000 });
    expect(requestParams(fake.http, 1)).not.toHaveProperty('sortColumn');
  });
});
