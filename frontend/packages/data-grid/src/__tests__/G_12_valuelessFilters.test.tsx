import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import ServerGrid from '../ServerGrid';
import { activeConditions, buildRequestFilters, headerSearchOperator, isActiveCondition } from '../request/filters';
import { readFiltersFromSearch, writeFiltersToSearch } from '../url/filterParams';
import type { Column, FilterConfig } from '../types/grid';
import { createFakeAdapters, listed, renderWithAdapters, requestParams } from '../test/fakeAdapters';

const blankName: FilterConfig = {
  name: { conditions: [{ id: '1', operator: 'blank', value: '' }], logic: 'AND' },
};

describe('G-12 value-less operators (unit)', () => {
  it('G_12_blank_and_notBlank_count_as_active_without_a_value', () => {
    expect(isActiveCondition({ operator: 'blank', value: '' })).toBe(true);
    expect(isActiveCondition({ operator: 'notBlank', value: undefined })).toBe(true);
    expect(isActiveCondition({ operator: 'contains', value: '  ' })).toBe(false);
    expect(activeConditions([{ operator: 'contains', value: '' }, { operator: 'notBlank', value: '' }])).toHaveLength(1);
  });

  it('G_12_value_less_conditions_are_sent_with_an_empty_value', () => {
    expect(buildRequestFilters(blankName, {}, [])).toEqual([
      { col: 'name', type: 'blank', value: '', operatorType: 'and' },
    ]);
  });

  it('G_12_value_less_conditions_survive_the_url_round_trip', () => {
    const search = writeFiltersToSearch('', 'products', blankName, ['name']);
    expect(readFiltersFromSearch(search, 'products', ['name'])).toEqual(blankName);
  });

  it('WEB_318_typed_header_search_compares_with_equals_and_text_with_contains', () => {
    expect(headerSearchOperator({ dataType: 'number' })).toBe('equals');
    expect(headerSearchOperator({ dataType: 'uuid' })).toBe('equals');
    expect(headerSearchOperator({ dataType: 'boolean' })).toBe('equals');
    expect(headerSearchOperator({ dataType: 'string' })).toBe('contains');
    expect(headerSearchOperator(undefined)).toBe('contains');
    const filters = buildRequestFilters({}, { price: '3' }, [{ field: 'price', headerName: 'Price', width: 90, dataType: 'number' }]);
    expect(filters).toEqual([{ col: 'price', type: 'equals', value: '3', operatorType: 'and' }]);
  });
});

const columns: Column[] = [
  { field: 'id', headerName: 'ID', width: 80, dataType: 'number', sortable: true, filterable: true },
  { field: 'name', headerName: 'Name', width: 150, sortable: true, filterable: true },
];
const access = { columns: [listed('id'), listed('name')] };

describe('G-12 value-less operators (component)', () => {
  it('G_12_a_blank_filter_restored_from_the_url_is_sent_and_shown', async () => {
    window.history.replaceState(null, '', `/?${writeFiltersToSearch('', 'products', blankName, ['name'])}`);
    const fake = createFakeAdapters({ rows: [{ id: 1, name: '' }], access });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination />,
      fake.adapters,
    );
    await waitFor(() => expect(fake.http).toHaveBeenCalled());
    expect(JSON.parse(requestParams(fake.http, 0).filters)).toEqual([
      { col: 'name', type: 'blank', value: '', operatorType: 'and' },
    ]);
    // The active-filter chip is there too (it used to be dropped for want of a value).
    expect(await screen.findByText('is empty')).toBeInTheDocument();
  });

  it('G_12_applying_not_blank_from_the_filter_dialog_reaches_the_server', async () => {
    const fake = createFakeAdapters({ rows: [{ id: 1, name: 'Cola' }], access });
    renderWithAdapters(
      <ServerGrid gridId="products" columns={columns} serverSide apiUrl="/api/products" pagination />,
      fake.adapters,
    );
    expect(await screen.findByText('Cola')).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByText('Name'));
    fireEvent.click(await screen.findByText('Filter'));
    const operator = (await screen.findByDisplayValue('Contains')) as HTMLSelectElement;
    fireEvent.change(operator, { target: { value: 'notBlank' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(
      () => {
        const last = requestParams(fake.http, fake.http.mock.calls.length - 1);
        expect(JSON.parse(last.filters ?? '[]')).toEqual([
          { col: 'name', type: 'notBlank', value: '', operatorType: 'and' },
        ]);
      },
      { timeout: 4000 },
    );
    // And it is in the URL, under this grid's key.
    expect(readFiltersFromSearch(window.location.search, 'products', ['name']).name.conditions[0].operator).toBe('notBlank');
  });
});
