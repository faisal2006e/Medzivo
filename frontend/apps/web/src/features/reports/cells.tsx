import type { ReactNode } from 'react';
import type { Column } from '@medicore/data-grid';
import { StatusDot, statusTone } from '@/components/ui/Badge';
import {
  codeColumn,
  dateColumn,
  dateTimeColumn,
  moneyColumn,
  numberColumn,
  quantityColumn,
  textColumn,
} from '@/components/grid/columns';
import { translateKey } from '@/i18n';
import { fmt, type Formatter } from '@/utils/format';
import type {
  ReportCell,
  ReportColumnDto,
  ReportColumnType,
  ReportDescriptorDto,
  ReportFigureDto,
  ReportRow,
} from './types';

/**
 * How a report's columns are drawn, and how they leave in a file.
 *
 * The server names a column's TYPE, never its presentation, so every report
 * with a money column gets the same money and every stock report the same
 * status badges without either knowing about the other. Names and labels are
 * the server's, unless a translation of them exists (`reports.names.{id}`,
 * `reports.columns.{key}`): English comes from the server as written.
 */

export function reportName(report: Pick<ReportDescriptorDto, 'id' | 'name'>): string {
  return translateKey(`reports.names.${report.id}.name`, { defaultValue: report.name });
}

export function reportDescription(report: Pick<ReportDescriptorDto, 'id' | 'description'>): string {
  return translateKey(`reports.names.${report.id}.description`, {
    defaultValue: report.description,
  });
}

export function columnLabel(column: Pick<ReportColumnDto, 'key' | 'label'>): string {
  return translateKey(`reports.columns.${column.key}`, { defaultValue: column.label });
}

export function figureLabel(figure: Pick<ReportFigureDto, 'key' | 'label'>): string {
  return translateKey(`reports.figures.${figure.key}`, { defaultValue: figure.label });
}

/* ── Status vocabularies ──────────────────────────────────────────────────── */

/** Where each vocabulary's words already live, so a report names a status as its own screen does. */
const VOCABULARY_KEYS: Record<string, (value: string) => string> = {
  gender: (value) => `patients.genders.${value}`,
  appointmentStatus: (value) => `appointments.statuses.${value}`,
  encounterStatus: (value) => `encounters.statuses.${value}`,
  followUpStatus: (value) => `followUps.statuses.${value}`,
  labOrderStatus: (value) => `labOrders.statuses.${value}`,
  labFlag: (value) => `labOrders.flags.${value}`,
};

/** `openingBalance` → "Opening balance": what an unknown value reads as, rather than a raw code. */
export function humanise(value: string): string {
  const spaced = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function statusLabel(vocabulary: string | null, value: string): string {
  const key = vocabulary ? VOCABULARY_KEYS[vocabulary]?.(value) : undefined;
  return key ? translateKey(key, { defaultValue: humanise(value) }) : humanise(value);
}

/** A word from a closed set, as the record's own screen writes it: a state, a flag, or just a word. */
function statusCell(vocabulary: string | null, value: string): ReactNode {
  const label = statusLabel(vocabulary, value);
  if (vocabulary === 'gender') return label;
  if (vocabulary === 'labFlag') {
    return <span className="font-semibold text-strike-700">{label}</span>;
  }
  return <StatusDot tone={statusTone(value)}>{label}</StatusDot>;
}

/* ── Values ───────────────────────────────────────────────────────────────── */

const blank = (value: ReportCell | undefined): value is null | undefined | '' =>
  value === null || value === undefined || value === '';

/** A value as a person reads it — what the cells, the PDF and the print all show. */
export function formatCell(
  type: ReportColumnType,
  value: ReportCell | undefined,
  vocabulary: string | null = null,
  format: Formatter = fmt(),
): string {
  if (blank(value)) return '';
  switch (type) {
    case 'money':
      return format.money(value as string | number);
    case 'quantity':
      return format.quantity(value as string | number);
    case 'number':
      return format.number(value as string | number);
    case 'percent':
      return `${format.number(value as string | number, { decimals: 1 })}%`;
    case 'date':
      return format.date(value);
    case 'month':
      return format.month(String(value));
    case 'datetime':
      return format.dateTime(value);
    case 'status':
      return statusLabel(vocabulary, String(value));
    default:
      return typeof value === 'boolean' ? (value ? '✓' : '') : String(value);
  }
}

const NUMERIC: ReadonlySet<ReportColumnType> = new Set(['money', 'quantity', 'number', 'percent']);

export function isNumeric(type: ReportColumnType): boolean {
  return NUMERIC.has(type);
}

/* ── The grid ─────────────────────────────────────────────────────────────── */

function widthFor(column: ReportColumnDto): number {
  switch (column.type) {
    case 'code':
      return 130;
    case 'number':
    case 'percent':
      return Math.max(90, column.label.length * 8 + 36);
    case 'money':
    case 'quantity':
      return Math.max(116, column.label.length * 8 + 36);
    case 'date':
    case 'month':
      return 120;
    case 'datetime':
      return 170;
    case 'status':
      return 140;
    default:
      return /patient|doctor|diagnosis|test|medicine|description|reason|category|name|line/i.test(column.key)
        ? 220
        : 160;
  }
}

/**
 * A report's visible columns as the grid's. The footer is the SERVER's totals
 * (over the whole result, exact), so the grid's own client-side sums are off.
 */
export function toGridColumns(columns: ReportColumnDto[]): Column[] {
  return columns
    .filter((column) => !column.hidden)
    .map((column): Column => {
      const label = columnLabel(column);
      const width = widthFor(column);
      const extra = { sortable: true, filterable: true, defaultAggregate: 'none' as const };
      switch (column.type) {
        case 'code':
          return codeColumn(column.key, label, width, extra);
        case 'number':
          return numberColumn(column.key, label, width, extra);
        case 'quantity':
          return quantityColumn(column.key, label, width, extra);
        case 'money':
          return moneyColumn(column.key, label, width, extra);
        case 'date':
          return dateColumn(column.key, label, width, extra);
        case 'datetime':
          return dateTimeColumn(column.key, label, width, extra);
        case 'percent':
        case 'month':
          return {
            field: column.key,
            headerName: label,
            width,
            dataType: column.type === 'percent' ? 'number' : 'string',
            ...extra,
            cellRenderer: (value: unknown) => formatCell(column.type, value as ReportCell),
          };
        case 'status':
          return {
            field: column.key,
            headerName: label,
            width,
            dataType: 'string',
            ...extra,
            cellRenderer: (value: unknown) =>
              blank(value as ReportCell) ? '' : statusCell(column.vocabulary, String(value)),
          };
        default:
          return textColumn(column.key, label, width, extra);
      }
    });
}

/* ── Files ────────────────────────────────────────────────────────────────── */

export interface ReportTable {
  headers: string[];
  /** Each row's cells, in column order, as the file should receive them. */
  rows: Array<Array<string | number>>;
  /** The footer row of the server's totals, or null when nothing is totalled. */
  totals: Array<string | number> | null;
}

/**
 * The table a file receives. `numbers: true` (a spreadsheet): money, quantities
 * and counts stay numbers so the sheet can add them up. Otherwise (a PDF, a
 * print) every cell is finished text, written the way the screen writes it.
 */
export function toReportTable(
  columns: ReportColumnDto[],
  rows: ReportRow[],
  totals: Record<string, ReportCell>,
  options: { numbers: boolean; totalLabel: string },
  format: Formatter = fmt(),
): ReportTable {
  const visible = columns.filter((column) => !column.hidden);
  const cell = (column: ReportColumnDto, value: ReportCell | undefined): string | number => {
    if (blank(value)) return '';
    if (options.numbers && isNumeric(column.type)) {
      const number = Number(value);
      return Number.isFinite(number) ? number : String(value);
    }
    return formatCell(column.type, value, column.vocabulary, format);
  };

  const totalled = visible.some((column) => column.total && !blank(totals[column.key]));
  return {
    headers: visible.map(columnLabel),
    rows: rows.map((row) => visible.map((column) => cell(column, row[column.key]))),
    totals: totalled
      ? visible.map((column, index) =>
          column.total ? cell(column, totals[column.key]) : index === 0 ? options.totalLabel : '',
        )
      : null,
  };
}

const toObject = (cells: Array<string | number>) =>
  Object.fromEntries(cells.map((value, index) => [`c${index}`, value]));

/** The same table as the export stack's columns and row objects (field = column index). */
export function toExportShape(table: ReportTable, columns: ReportColumnDto[], numbers: boolean) {
  const visible = columns.filter((column) => !column.hidden);
  const exportColumns: Column[] = visible.map((column, index) => ({
    field: `c${index}`,
    headerName: table.headers[index] ?? column.key,
    width: widthFor(column),
    dataType: numbers && isNumeric(column.type) ? 'number' : 'string',
  }));
  const data = table.rows.map(toObject);
  if (table.totals) data.push(toObject(table.totals));
  return { columns: exportColumns, data };
}
