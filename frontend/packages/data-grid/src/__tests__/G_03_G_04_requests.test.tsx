import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { LatestRequestGate } from '../request/requestGate';
import type { Column } from '../types/grid';
import { createFakeAdapters, deferred, envelope, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];

const WAIT = { timeout: 4000 };

const serviceUnavailable = () =>
  Object.assign(new Error('Service unavailable'), {
    response: { status: 503, data: { message: 'Service unavailable' } },
  });

describe('G-3 "Try again" after a failed request (unit)', () => {
  it('G_03_a_failed_request_forgets_its_key_so_the_same_request_can_go_again', () => {
    const gate = new LatestRequestGate();
    const first = gate.begin('page-1', false)!;
    expect(first).not.toBeNull();
    expect(gate.settle(first, false)).toBe(true);
    // The identical request is allowed again — BackOffice skipped it as a duplicate.
    expect(gate.begin('page-1', false)).not.toBeNull();
  });

  it('G_03_a_successful_request_is_still_deduplicated', () => {
    const gate = new LatestRequestGate();
    const first = gate.begin('page-1', false)!;
    gate.settle(first, true);
    expect(gate.begin('page-1', false)).toBeNull();
    gate.forget();
    expect(gate.begin('page-1', false)).not.toBeNull();
  });
});

describe('G-4 a newer request supersedes the one in flight (unit)', () => {
  it('G_04_the_in_flight_request_is_aborted_and_the_newer_one_goes_out', () => {
    const gate = new LatestRequestGate();
    const older = gate.begin('sort=name', true)!;
    const newer = gate.begin('sort=id', false)!;
    expect(newer).not.toBeNull();
    expect(older.signal.aborted).toBe(true);
    // The older one's outcome is ignored; the newer one inherits "replace rows".
    expect(gate.settle(older, true)).toBe(false);
    expect(newer.replaceRows).toBe(true);
    expect(gate.isCurrent(newer)).toBe(true);
  });

  it('G_04_an_identical_request_while_one_is_in_flight_is_not_duplicated', () => {
    const gate = new LatestRequestGate();
    gate.begin('sort=name', false);
    expect(gate.begin('sort=name', false)).toBeNull();
  });
});

describe('G-3 "Try again" (component)', () => {
  it('G_03_try_again_after_a_failure_really_refetches', async () => {
    const fake = createFakeAdapters();
    // The grid tries once more by itself before it says anything.
    fake.http
      .mockRejectedValueOnce(serviceUnavailable())
      .mockRejectedValueOnce(serviceUnavailable())
      .mockResolvedValueOnce(envelope([{ id: 1, name: 'Recovered row' }]));

    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" pagination />, fake.adapters);

    await screen.findByText(/Server error \(503\)/, {}, WAIT);
    const retry = screen.getByText(/try again/i).closest('button')!;
    expect(retry).not.toBeNull();

    fireEvent.click(retry);

    expect(await screen.findByText('Recovered row', {}, WAIT)).toBeInTheDocument();
    expect(fake.http).toHaveBeenCalledTimes(3);
    // The very same request went out again: it was the dedupe key that made
    // BackOffice's button a no-op.
    expect(requestParams(fake.http, 2)).toEqual(requestParams(fake.http, 0));
  });

  it('a first request that fails quickly is tried again before anything is said', async () => {
    const fake = createFakeAdapters();
    fake.http
      .mockRejectedValueOnce(serviceUnavailable())
      .mockResolvedValueOnce(envelope([{ id: 1, name: 'Recovered row' }]));
    const onDataChange = vi.fn<(rows: any[]) => void>();
    const said: string[] = [];
    const { container } = renderWithAdapters(
      <ServerGrid columns={columns} serverSide apiUrl="/api/products" onDataChange={onDataChange} />,
      fake.adapters,
    );
    const watch = new MutationObserver(() => {
      if (container.querySelector('.error-container')) said.push('error');
      if (!container.querySelector('.grid-skeleton') && !screen.queryByText('Recovered row')) said.push('gap');
    });
    watch.observe(container, { childList: true, subtree: true });

    expect(await screen.findByText('Recovered row', {}, WAIT)).toBeInTheDocument();
    watch.disconnect();
    expect(fake.http).toHaveBeenCalledTimes(2);
    expect(said).toEqual([]);
    expect(fake.toast).not.toHaveBeenCalled();
    // The host heard nothing either until there was an answer: no "0 records" meanwhile.
    await waitFor(() => expect(onDataChange.mock.calls.map(([rows]) => rows.length)).toEqual([1]));
  });

  it('G_03_an_error_envelope_is_retried_too', async () => {
    const fake = createFakeAdapters();
    const busy = { data: { isSuccess: false, message: 'Grid is busy', response: null }, status: 200 };
    fake.http
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(envelope([{ id: 7, name: 'Second try' }]));
    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" />, fake.adapters);
    fireEvent.click(await screen.findByRole('button', { name: /try again/i }, WAIT));
    expect(await screen.findByText('Second try', {}, WAIT)).toBeInTheDocument();
  });
});

/** Sort through the column menu (explicit direction; no geometry needed). */
async function sortBy(headerText: string, item: 'Sort ascending' | 'Sort descending' = 'Sort ascending') {
  fireEvent.contextMenu(screen.getByText(headerText));
  fireEvent.click(await screen.findByText(item));
}

describe('G-4 the request gate under React StrictMode', () => {
  it('G_04_an_aborted_request_is_forgotten_so_a_remount_can_send_it_again', () => {
    const gate = new LatestRequestGate();
    gate.begin('page-1', false);
    gate.abort();
    expect(gate.begin('page-1', false)).not.toBeNull();
  });

  it('G_04_the_grid_loads_under_strict_mode_double_mounting', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'Strict row' }] });
    renderWithAdapters(
      <React.StrictMode>
        <ServerGrid columns={columns} serverSide apiUrl="/api/products" pagination />
      </React.StrictMode>,
      fake.adapters,
    );
    expect(await screen.findByText('Strict row', {}, WAIT)).toBeInTheDocument();
  });

  it('G_04_a_grid_with_column_access_loads_under_strict_mode_with_one_access_request', async () => {
    const fake = createFakeAdapters({
      rows: [{ id: 1, name: 'Strict access row' }],
      access: { columns: [{ field: 'id', allowedToView: true }, { field: 'name', allowedToView: true }] },
    });
    renderWithAdapters(
      <React.StrictMode>
        <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination />
      </React.StrictMode>,
      fake.adapters,
    );
    expect(await screen.findByText('Strict access row', {}, WAIT)).toBeInTheDocument();
    expect(fake.getMine).toHaveBeenCalledTimes(1);
  });
});

describe('G-4 last user intent wins (component)', () => {
  it('G_04_a_sort_change_made_while_a_request_is_in_flight_is_not_dropped', async () => {
    const fake = createFakeAdapters();
    const slowNameSort = deferred<any>();
    const idSort = deferred<any>();
    fake.http
      .mockResolvedValueOnce(envelope([{ id: 1, name: 'Initial row' }]))
      .mockImplementationOnce(() => slowNameSort.promise)
      .mockImplementationOnce(() => idSort.promise);

    renderWithAdapters(<ServerGrid columns={columns} serverSide apiUrl="/api/products" pagination />, fake.adapters);
    expect(await screen.findByText('Initial row', {}, WAIT)).toBeInTheDocument();

    // 1st change: sort by name — its request stays in flight.
    await sortBy('Name');
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(2), WAIT);
    expect(requestParams(fake.http, 1)).toMatchObject({ sortColumn: 'name', sortDirection: 'asc' });

    // 2nd change while the 1st is still in flight: sort by id descending.
    await sortBy('ID', 'Sort descending');
    await waitFor(() => expect(fake.http).toHaveBeenCalledTimes(3), WAIT);
    expect(requestParams(fake.http, 2)).toMatchObject({ sortColumn: 'id', sortDirection: 'desc' });
    // The superseded request was aborted through its signal.
    expect(fake.http.mock.calls[1][0].signal?.aborted).toBe(true);

    // The newer answer lands first; the stale one arrives late and is ignored.
    await act(async () => idSort.resolve(envelope([{ id: 9, name: 'Sorted by id' }])));
    expect(await screen.findByText('Sorted by id', {}, WAIT)).toBeInTheDocument();
    await act(async () => slowNameSort.resolve(envelope([{ id: 5, name: 'Stale name sort' }])));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Stale name sort')).not.toBeInTheDocument();
    expect(screen.getByText('Sorted by id')).toBeInTheDocument();
  });
});
