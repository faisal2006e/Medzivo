import { describe, expect, it } from 'vitest';
import { buildRequestFilters } from '../request/filters';
import type { Column } from '../types/grid';

const columns: Column[] = [
  {
    field: 'status',
    headerName: 'Status',
    width: 120,
    dataType: 'string',
    searchValueTransformer: (typed) => (typed.toLowerCase() === 'waiting' ? 'checkedIn' : typed),
  },
  { field: 'name', headerName: 'Name', width: 150, dataType: 'string' },
];

const two: Column[] = [
  {
    field: 'status',
    headerName: 'Status',
    width: 120,
    dataType: 'string',
    searchFilters: (typed) =>
      typed === 'planned, overdue'
        ? [
            { col: 'isOverdue', type: 'equals', value: 'True' },
            { col: 'status', type: 'contains', value: 'planned' },
          ]
        : null,
  },
];

describe('a cell that says two things', () => {
  const both = [
    { col: 'isOverdue', type: 'equals', value: 'True', operatorType: 'and' },
    { col: 'status', type: 'contains', value: 'planned', operatorType: 'and' },
  ];
  const filter = (operator: string, value: string) =>
    ({ status: { conditions: [{ id: '1', operator, value }], logic: 'AND' } }) as Parameters<typeof buildRequestFilters>[0];

  it('is found by both, from the box under its heading and from its filter', () => {
    expect(buildRequestFilters({}, { status: ' planned, overdue ' }, two)).toEqual(both);
    expect(buildRequestFilters(filter('contains', 'planned, overdue'), {}, two)).toEqual(both);
  });

  it('is searched as any other when the column has no reading of the text', () => {
    const usual = [{ col: 'status', type: 'contains', value: 'planned', operatorType: 'and' }];
    expect(buildRequestFilters({}, { status: 'planned' }, two)).toEqual(usual);
    expect(buildRequestFilters(filter('startsWith', 'planned, overdue'), {}, two)[0]?.type).toBe('startsWith');
  });

  it('never asks for a field the caller may not see', () => {
    const sent = buildRequestFilters({}, { status: 'planned, overdue' }, two, new Set(['status']));
    expect(sent).toEqual([{ col: 'status', type: 'contains', value: 'planned, overdue', operatorType: 'and' }]);
  });
});

describe('a column filter on a value the server stores under another word', () => {
  it('sends what the server stores, as the header search does', () => {
    const filters = buildRequestFilters(
      {
        status: { conditions: [{ id: '1', operator: 'equals', value: 'Waiting' }], logic: 'AND' },
        name: { conditions: [{ id: '2', operator: 'contains', value: 'Waiting' }], logic: 'AND' },
      },
      {},
      columns,
    );
    expect(filters.map(({ col, value }) => [col, value])).toEqual([
      ['status', 'checkedIn'],
      ['name', 'Waiting'],
    ]);
  });

  it('leaves the server’s own value alone', () => {
    const [filter] = buildRequestFilters(
      { status: { conditions: [{ id: '1', operator: 'notEquals', value: 'checkedIn' }], logic: 'AND' } },
      {},
      columns,
    );
    expect(filter?.value).toBe('checkedIn');
  });
});
