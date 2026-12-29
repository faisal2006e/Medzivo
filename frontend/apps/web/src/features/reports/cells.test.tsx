import { describe, expect, it } from 'vitest';
import { makeDailyResult } from '@/test/reports';
import {
  formatCell,
  humanise,
  reportName,
  statusLabel,
  toExportShape,
  toGridColumns,
  toReportTable,
} from './cells';

describe('report cells', () => {
  it('write each type the way every screen does', () => {
    expect(formatCell('money', '1250.5')).toBe('£1,250.50');
    expect(formatCell('quantity', '2.500')).toBe('2.5');
    expect(formatCell('number', 1200)).toBe('1,200');
    expect(formatCell('percent', '32.14')).toBe('32.1%');
    expect(formatCell('date', '2026-09-14')).toBe('14/09/2026');
    expect(formatCell('month', '2026-09')).toBe('September 2026');
    expect(formatCell('money', null)).toBe('');
  });

  it('say a status in the words its vocabulary already has', () => {
    expect(statusLabel('encounterStatus', 'pendingReview')).toBe('Waiting for review');
    expect(statusLabel('labFlag', 'high')).toBe('High');
    expect(statusLabel('gender', 'female')).toBe('Female');
    expect(statusLabel(null, 'someNewThing')).toBe('Some new thing');
    expect(humanise('not_marked')).toBe('Not marked');
  });

  it('use the server’s name unless a translation exists', () => {
    expect(reportName({ id: 'made-up', name: 'Made up' })).toBe('Made up');
  });

  it('leave hidden columns out of the grid', () => {
    const [date, visits] = makeDailyResult().columns;
    const columns = [date!, { ...visits!, hidden: true }];
    expect(toGridColumns(columns).map((column) => column.field)).toEqual(['date']);
    // The footer is the server's totals; the grid adds nothing up itself.
    expect(
      toGridColumns(makeDailyResult().columns).every(
        (column) => column.defaultAggregate === 'none',
      ),
    ).toBe(true);
  });
});

describe('a report as a file', () => {
  const result = makeDailyResult();

  it('keeps numbers numbers for a spreadsheet, with the server totals in the last row', () => {
    const table = toReportTable(result.columns, result.rows, result.totals, {
      numbers: true,
      totalLabel: 'Total',
    });
    expect(table.headers).toEqual(['Date', 'Consultations', 'Signed', 'Cancelled']);
    expect(table.rows).toEqual([
      ['13/09/2026', 3, 2, 1],
      ['14/09/2026', 1, 1, 0],
    ]);
    expect(table.totals).toEqual(['Total', 4, 3, 1]);

    const shape = toExportShape(table, result.columns, true);
    expect(shape.columns.map((column) => column.dataType)).toEqual([
      'string',
      'number',
      'number',
      'number',
    ]);
    expect(shape.data).toHaveLength(3);
    expect(shape.data[2]).toEqual({ c0: 'Total', c1: 4, c2: 3, c3: 1 });
  });

  it('writes every cell as the screen does for a PDF or a print', () => {
    const table = toReportTable(result.columns, result.rows, result.totals, {
      numbers: false,
      totalLabel: 'Total',
    });
    expect(table.rows[1]).toEqual(['14/09/2026', '1', '1', '0']);
    expect(table.totals).toEqual(['Total', '4', '3', '1']);
  });

  it('has no totals row when nothing is totalled, and never a hidden column', () => {
    const columns = result.columns.map((column) => ({
      ...column,
      total: false,
      hidden: column.key === 'cancelled',
    }));
    const table = toReportTable(columns, result.rows, {}, {
      numbers: false,
      totalLabel: 'Total',
    });
    expect(table.totals).toBeNull();
    expect(table.headers).toEqual(['Date', 'Consultations', 'Signed']);
    expect(table.rows[1]).toEqual(['14/09/2026', '1', '1']);
  });
});
