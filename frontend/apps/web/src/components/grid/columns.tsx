import type { Column } from '@medicore/data-grid';
import type { ReactNode } from 'react';
import { StatusDot, UsualState, type Tone } from '@/components/ui/Badge';
import { Icon, type IconName } from '@/components/ui/Icon';
import { Link } from 'react-router';
import { t } from '@/i18n';
import { fmt } from '@/utils/format';

/**
 * Column helpers: the few shapes every list repeats, each rendering through
 * the business's formatter (docs/05 §5). A column that draws an element, or a
 * word for a stored value, also gives its `exportText`, so a file and a printed
 * list say what the screen says.
 *
 * Sortable/filterable are left to the server's column metadata (G-2/G-10):
 * whatever the grid definition allows, the grid offers.
 */

type Extra = Partial<Omit<Column, 'field' | 'headerName'>>;

export function textColumn(
  field: string,
  headerName: string,
  width = 160,
  extra: Extra = {},
): Column {
  return { field, headerName, width, dataType: 'string', ...extra };
}

/** An identifier (username, code): `.cell-mono` lines its figures up; the face already tells 0 from O. */
export function codeColumn(
  field: string,
  headerName: string,
  width = 130,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'string',
    cellRenderer: (value: unknown) =>
      value == null || value === '' ? '' : <span className="cell-mono">{String(value)}</span>,
    ...extra,
  };
}

/**
 * The column that names the row: a link that opens the record on one click, so
 * nobody has to discover the double-click. Exports carry the plain value. The
 * function is given the row: list the fields it reads in `requiredFields`.
 */
export function recordColumn<TRow>(
  field: string,
  headerName: string,
  width: number,
  to: (row: TRow) => string,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'string',
    cellRenderer: (value: unknown, row?: TRow) =>
      value == null || value === '' || !row ? (
        String(value ?? '')
      ) : (
        <Link to={to(row)} className="font-medium text-ink hover:text-pen-700 hover:underline">
          {String(value)}
        </Link>
      ),
    ...extra,
  };
}

/**
 * The name of a row whose record opens in a dialog, or as a file, instead of on a page of its own:
 * one click on the name opens it. (`recordColumn` is the same for a record with an address.) Exports
 * carry the plain value. The function is given the row: list what it reads in `requiredFields`.
 */
export function openColumn<TRow>(
  field: string,
  headerName: string,
  width: number,
  open: (row: TRow) => void,
  extra: Extra = {},
): Column {
  return { field, headerName, width, dataType: 'string', cellRenderer: openCell(open), ...extra };
}

/** The cell alone, for a column that is made elsewhere. */
export function openCell<TRow>(open: (row: TRow) => void) {
  return (value: unknown, row?: TRow) =>
    value == null || value === '' || !row ? (
      String(value ?? '')
    ) : (
      <button
        type="button"
        onClick={() => open(row)}
        className="max-w-full cursor-pointer truncate text-start font-medium text-ink hover:text-pen-700 hover:underline"
      >
        {String(value)}
      </button>
    );
}

/** A calendar date (`yyyy-MM-dd`), never time-zone shifted. */
export function dateColumn(
  field: string,
  headerName: string,
  width = 120,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'date',
    cellRenderer: (value: unknown) => fmt().date(value),
    ...extra,
  };
}

/** An instant, on the business's clock. */
export function dateTimeColumn(
  field: string,
  headerName: string,
  width = 165,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'datetime',
    cellRenderer: (value: unknown) => fmt().dateTime(value),
    ...extra,
  };
}

export function numberColumn(
  field: string,
  headerName: string,
  width = 110,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'number',
    // Counts are not totals: no footer sum unless a page asks for one.
    defaultAggregate: 'none',
    cellRenderer: (value: unknown) => fmt().number(value as string | number | null),
    ...extra,
  };
}

/** A decimal-string stock quantity: up to three places, trailing zeros dropped. Never summed by default. */
export function quantityColumn(
  field: string,
  headerName: string,
  width = 110,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'number',
    defaultAggregate: 'none',
    cellRenderer: (value: unknown) => fmt().quantity(value as string | number | null),
    ...extra,
  };
}

/** A signed movement ("+5", "-2"), coloured by direction. Exports carry the raw value. */
export function signedQuantityColumn(
  field: string,
  headerName: string,
  width = 110,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'number',
    defaultAggregate: 'none',
    cellRenderer: (value: unknown) => {
      const text = fmt().quantity(value as string | number | null);
      if (!text) return '';
      if (text.startsWith('-')) return <span className="text-strike-700 tabular-nums">{text}</span>;
      return text === '0' ? text : <span className="text-mark-700 tabular-nums">+{text}</span>;
    },
    ...extra,
  };
}

/**
 * Lets a person search an enum column by the words they read ("opening")
 * rather than the value the server stores ("openingBalance"): one label
 * matching the typed text sends its value; anything else is sent as typed.
 */
function enumSearch(labels: Record<string, string>): (typed: string) => string {
  return (typed) => {
    const needle = typed.trim().toLocaleLowerCase();
    if (!needle) return typed;
    const hits = Object.entries(labels).filter(([, label]) =>
      label.toLocaleLowerCase().includes(needle),
    );
    return hits.length === 1 ? hits[0]![0] : typed;
  };
}

/**
 * The search of a status column that says a second thing beside the status ("Planned, overdue"). Both are
 * found by what is on the screen: "overdue", "planned" and "planned, overdue". `flag` is the yes/no field
 * behind the second word.
 */
export function flaggedSearch(
  field: string,
  statuses: Record<string, { label: string }>,
  flag: { field: string; word: string },
): NonNullable<Column['searchFilters']> {
  const toServer = enumSearch(
    Object.fromEntries(Object.entries(statuses).map(([value, { label }]) => [value, label])),
  );
  const word = flag.word.toLocaleLowerCase();
  return (typed) => {
    // The last word, or as much of it as is written; what stands before it is the status.
    const parts = /^(?:(.*?)[\s,]+)?([^\s,]{3,})$/.exec(typed.trim().toLocaleLowerCase());
    if (!parts || !word.startsWith(parts[2]!)) return null;
    return [
      { col: flag.field, type: 'equals', value: 'True' },
      ...(parts[1] ? [{ col: field, type: 'contains' as const, value: toServer(parts[1]) }] : []),
    ];
  };
}

/** A camelCase enum shown by its translated label ("openingBalance" → "Opening balance"). */
export function labelColumn(
  field: string,
  headerName: string,
  labels: Record<string, string>,
  width = 140,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'string',
    cellRenderer: (value: unknown) =>
      value == null ? '' : (labels[String(value)] ?? String(value)),
    exportText: (value: unknown) => labels[String(value)] ?? String(value),
    searchValueTransformer: enumSearch(labels),
    ...extra,
  };
}

/** A document status: a dot in its tone, and the word ("draft" → an amber dot, "Draft"). */
export function statusColumn(
  field: string,
  headerName: string,
  statuses: Record<string, { label: string; tone: Tone }>,
  width = 120,
  extra: Extra = {},
): Column {
  const labels = Object.fromEntries(
    Object.entries(statuses).map(([value, { label }]) => [value, label]),
  );
  return {
    field,
    headerName,
    width,
    dataType: 'string',
    cellRenderer: (value: unknown) => {
      if (value == null || value === '') return '';
      const status = statuses[String(value)];
      return status ? <StatusDot tone={status.tone}>{status.label}</StatusDot> : String(value);
    },
    exportText: (value: unknown) => labels[String(value)] ?? String(value),
    searchValueTransformer: enumSearch(labels),
    ...extra,
  };
}

/** A decimal-string amount in the business currency. */
export function moneyColumn(
  field: string,
  headerName: string,
  width = 130,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'number',
    cellRenderer: (value: unknown) => fmt().money(value as string | number | null),
    ...extra,
  };
}

export interface BadgeColumnOptions {
  trueLabel: string;
  /** Left out for a flag that is only said when it is set ("Urgent"): the cell is then empty. */
  falseLabel?: string;
  trueTone?: Tone;
  falseTone?: Tone;
  /** True is how things usually are ("Active"): a plain grey word, so the others stand out. */
  usual?: boolean;
}

const isOn = (value: unknown) => value === true || value === 1 || value === 'true';

/** A flag as a word: "Inactive" with a grey dot, "Locked" with a red one. */
export function booleanBadgeColumn(
  field: string,
  headerName: string,
  {
    trueLabel,
    falseLabel = '',
    trueTone = 'mark',
    falseTone = 'neutral',
    usual = false,
  }: BadgeColumnOptions,
  width = 110,
  extra: Extra = {},
): Column {
  return {
    field,
    headerName,
    width,
    dataType: 'boolean',
    cellRenderer: (value: unknown) => {
      const on = isOn(value);
      const label = on ? trueLabel : falseLabel;
      if (value == null || !label) return '';
      if (on && usual) return <UsualState>{label}</UsualState>;
      return <StatusDot tone={on ? trueTone : falseTone}>{label}</StatusDot>;
    },
    exportText: (value: unknown) => (isOn(value) ? trueLabel : falseLabel),
    booleanLabels: {
      true: trueLabel,
      false:
        falseLabel ||
        t('common.notSo', { state: trueLabel.charAt(0).toLocaleLowerCase() + trueLabel.slice(1) }),
    },
    ...extra,
  };
}

/**
 * The icon of a row-menu entry (`rowMenuItems`), drawn like the grid's own
 * View / Edit / Delete, so every label in the menu starts on one line.
 */
export function rowMenuIcon(name: IconName): ReactNode {
  return <Icon name={name} />;
}
