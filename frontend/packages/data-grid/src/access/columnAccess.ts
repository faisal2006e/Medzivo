import type { ColumnAccessItemDto, GridColumnAccessResponseDto } from '../adapters/types';

/**
 * G-2: permission-restricted columns.
 *
 * The server's column-access response lists ONLY the columns the caller may
 * see; a column it does not list is permission-restricted (a receptionist and the
 * product cost, say) or unknown to the grid definition. BackOffice kept such
 * columns and rendered them as empty — a header with nothing under it, still
 * in the column chooser, still requested, still filterable (and a filter on it
 * makes the server reject the whole request).
 *
 * Absent columns are now removed: from the table, the chooser, the menus, the
 * lean `columns` request and every filter. A column the USER hid is different —
 * the server lists it with `allowedToView: false` — and it stays in the chooser,
 * unticked, so it can be turned back on.
 */

interface AccessibleColumn {
  field: string;
  dataType?: string;
  sortable?: boolean;
  filterable?: boolean;
  exportable?: boolean;
  defaultAggregate?: string;
}

/**
 * Columns the grid synthesises itself (the row-actions column, skeleton
 * placeholders). They are not data columns, so the server never lists them and
 * they are never stripped.
 */
export const isSyntheticColumn = (column: { field: string; dataType?: string }): boolean =>
  column.dataType === 'actions' || column.field === 'actions' || column.field.startsWith('__');

/** The listed items by field. A legacy `isTenantRestricted` item counts as absent. */
export function listedColumns(response: GridColumnAccessResponseDto | null | undefined): Map<string, ColumnAccessItemDto> | null {
  if (!response) return null;
  const map = new Map<string, ColumnAccessItemDto>();
  for (const item of response.columns ?? []) {
    if (!item?.field || item.isTenantRestricted === true) continue;
    map.set(item.field, item);
  }
  return map;
}

/** The fields the caller may see, or null when the response is not known. */
export function listedFieldSet(response: GridColumnAccessResponseDto | null | undefined): Set<string> | null {
  const listed = listedColumns(response);
  return listed ? new Set(listed.keys()) : null;
}

const AGGREGATES: Record<string, string> = {
  sum: 'sum',
  min: 'min',
  max: 'max',
  count: 'count',
  avg: 'average',
  average: 'average',
};

/** The grid's aggregate name for a server one (`avg` → `average`); undefined for none/unknown. */
export const toGridAggregate = (value: string | null | undefined): string | undefined =>
  value ? AGGREGATES[value.toLowerCase()] : undefined;

/**
 * Server capability metadata onto a host column. The host's own value is kept
 * where it set one; the server fills the gaps, and a server `false` always wins
 * for sortable / filterable / exportable because the server enforces it.
 * Returns the same object when nothing changes.
 */
export function mergeColumnMeta<T extends AccessibleColumn>(column: T, item: ColumnAccessItemDto): T {
  const next: AccessibleColumn = { ...column };
  let changed = false;

  for (const key of ['sortable', 'filterable', 'exportable'] as const) {
    const server = item[key];
    if (server === undefined || server === null) continue;
    const merged = server === false ? false : (column[key] ?? server);
    if (merged !== column[key]) {
      next[key] = merged;
      changed = true;
    }
  }

  if (!column.dataType && item.dataType) {
    next.dataType = item.dataType;
    changed = true;
  }

  // A real aggregate from the grid definition becomes the footer's default
  // (a user's own footer choice still wins); `none` leaves the grid's
  // amount/quantity heuristic alone.
  const aggregate = toGridAggregate(item.aggregate);
  if (!column.defaultAggregate && aggregate) {
    next.defaultAggregate = aggregate;
    changed = true;
  }

  return changed ? (next as T) : column;
}

/**
 * G-2: `columns` without the ones the response does not list, with server
 * metadata merged into the rest. A null response (not loaded, failed, or no
 * gridId) leaves the columns as they are.
 */
export function applyColumnAccess<T extends AccessibleColumn>(
  columns: readonly T[],
  response: GridColumnAccessResponseDto | null | undefined,
): T[] {
  const listed = listedColumns(response);
  if (!listed) return columns as T[];
  const result: T[] = [];
  for (const column of columns) {
    if (isSyntheticColumn(column)) {
      result.push(column);
      continue;
    }
    const item = listed.get(column.field);
    if (!item) continue; // restricted: removed, not rendered empty
    result.push(mergeColumnMeta(column, item));
  }
  return result;
}
