import type { SeriesTone } from '@/features/dashboard/charts';
import type { Formatter } from '@/utils/format';
import { formatCell, isNumeric } from './cells';
import type { ReportCell, ReportColumnDto, ReportResultDto, ReportRow } from './types';

/** As many as can be told apart: a longer report is read in its table. */
const MOST_BARS = 12;
const MOST_COLUMNS = 31;

export const CHART_TONES: readonly SeriesTone[] = ['pen', 'graphite', 'flag', 'mark'];

export interface DrawnChart {
  kind: 'columns' | 'bars';
  label: ReportColumnDto;
  measured: ReportColumnDto[];
  /** Another column that tells apart two rows with the same label, when there are any. */
  detail: ReportColumnDto | null;
  rows: ReportRow[];
  /** How many of the report's rows are drawn, when that is not all of them. */
  cutTo: number | null;
}

/** What there is to draw: nothing without a chart, its columns, or two rows to compare. */
export function chartOf(result: ReportResultDto): DrawnChart | null {
  const chart = result.chart;
  if (!chart || result.rows.length < 2) return null;
  const byKey = (key: string) => result.columns.find((column) => column.key === key);
  const label = byKey(chart.label);
  const measured = chart.values.map(byKey).filter((column) => column !== undefined);
  if (!label || measured.length === 0) return null;

  const most = chart.kind === 'bars' ? MOST_BARS : MOST_COLUMNS;
  const rows = result.rows.slice(0, most);
  const isTime = label.type === 'date' || label.type === 'month' || label.type === 'datetime';
  return {
    kind: chart.kind,
    label,
    measured,
    detail:
      new Set(rows.map((row) => row[label.key])).size < rows.length
        ? (result.columns.find(
            (column) => !column.hidden && column !== label && !isNumeric(column.type),
          ) ?? null)
        : null,
    // Time runs from left to right, whichever way the table is sorted.
    rows:
      chart.kind === 'columns' && isTime
        ? rows.toSorted((a, b) => String(a[label.key] ?? '').localeCompare(String(b[label.key] ?? '')))
        : rows,
    cutTo: result.rows.length > most ? most : null,
  };
}

export function toNumber(value: ReportCell | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Under a column there is room for "14 Sep" or "Sep", not for the whole date. */
export function axisLabel(
  column: ReportColumnDto,
  value: ReportCell | undefined,
  format: Formatter,
): string {
  if (column.type === 'date' || column.type === 'datetime') return format.shortDate(value);
  if (column.type === 'month') {
    const month = Number(String(value ?? '').split('-')[1]);
    return format.monthNames('short')[month - 1] ?? '';
  }
  return formatCell(column.type, value, column.vocabulary, format);
}

/** "Doctor" inside a sentence is "doctor"; "ICD code" stays as it is. */
export function inSentence(label: string): string {
  return /^\p{Lu}\p{Ll}/u.test(label) ? label.charAt(0).toLocaleLowerCase() + label.slice(1) : label;
}
