import type { ColumnAccessItemDto, GridColumnAccessResponseDto, SaveGridColumnAccessDto } from '../adapters/types';
import { isSyntheticColumn, listedColumns, mergeColumnMeta, toGridAggregate } from '../access/columnAccess';

/**
 * Per-user column settings: what is loaded from and saved to
 * `/api/grid-column-access/me`, as pure functions.
 *
 * G-11: BackOffice persisted visibility, width and the footer aggregate, but
 * not the column ORDER or PINNING — `updateColumns` applied only visible/width
 * from the grid's column list, and the save shim sent `sortOrder: null`. A
 * user's drag-reorder and their frozen columns were gone on the next visit.
 * Both now round-trip: the order as `sortOrder` (the column's index), pinning
 * as `isPinned`.
 */

export type AggregateType = 'sum' | 'min' | 'max' | 'count' | 'average' | 'none';

/** The column fields these functions read and write. */
export interface SettingsColumn {
  field: string;
  headerName?: string;
  width?: number;
  visible?: boolean;
  pinned?: 'left';
  dataType?: string;
  sortable?: boolean;
  filterable?: boolean;
  exportable?: boolean;
  defaultAggregate?: string;
}

/** Synthetic columns (row actions, placeholders) are never persisted. */
export const isPersistableColumn = (field: string): boolean => !isSyntheticColumn({ field });

const DEFAULT_WIDTH = 95;

const withDefaults = <T extends SettingsColumn>(column: T): T => ({
  ...column,
  visible: column.visible !== false,
  width: column.width || DEFAULT_WIDTH,
});

/**
 * The host's column definitions with the user's effective settings applied.
 *
 * - G-2: a column the response does not list is removed.
 * - Visibility, width and aggregate come from the response. Before anything was ever saved
 *   (`lastModified` null) a column the screen starts hidden stays hidden. The server's label
 *   (`displayName`) names only a column the screen left without a heading.
 * - G-11: pinning from `isPinned` (null keeps the definition's own), order from
 *   `sortOrder` — columns with one first, ascending; the rest keep their
 *   definition order after them (a column added to the grid since the user
 *   last saved lands at the end).
 *
 * A null response (not loaded / failed) returns the definitions with defaults.
 */
export function mergeAccessIntoColumns<T extends SettingsColumn>(
  defaultColumns: readonly T[],
  response: GridColumnAccessResponseDto | null | undefined,
): { columns: T[]; aggregates: Map<string, AggregateType> } {
  const aggregates = new Map<string, AggregateType>();
  const listed = listedColumns(response);
  if (!listed) return { columns: defaultColumns.map(withDefaults), aggregates };
  // Until somebody (this person, or an administrator for everyone) saves a choice, the server can only
  // say "visible": which columns a screen shows at first is the screen's own decision.
  const neverSaved = response?.lastModified === null;

  const kept: Array<{ column: T; index: number; sortOrder: number | null }> = [];
  defaultColumns.forEach((column, index) => {
    if (!isPersistableColumn(column.field)) {
      kept.push({ column: withDefaults(column), index, sortOrder: null });
      return;
    }
    const item = listed.get(column.field);
    if (!item) return; // G-2
    kept.push({ column: applyItem(column, item, neverSaved), index, sortOrder: numberOrNull(item.sortOrder) });

    const aggregate = toGridAggregate(item.aggregateType);
    if (aggregate) aggregates.set(column.field, aggregate as AggregateType);
  });

  kept.sort((a, b) => {
    if (a.sortOrder !== null && b.sortOrder !== null) {
      return a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.index - b.index;
    }
    if (a.sortOrder !== null) return -1;
    if (b.sortOrder !== null) return 1;
    return a.index - b.index;
  });

  return { columns: kept.map((k) => k.column), aggregates };
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function applyItem<T extends SettingsColumn>(column: T, item: ColumnAccessItemDto, neverSaved: boolean): T {
  const merged = mergeColumnMeta(column, item);
  const label = typeof item.displayName === 'string' && item.displayName.trim() !== '' ? item.displayName.trim() : undefined;
  // Width may come back null / 0 when there is no override: keep the
  // definition's natural width — never let it collapse to 0.
  return {
    ...merged,
    ...(label && !column.headerName ? { headerName: label } : {}),
    visible: item.allowedToView !== false && !(neverSaved && column.visible === false),
    width: item.width || column.width || DEFAULT_WIDTH,
    pinned: item.isPinned === null || item.isPinned === undefined ? column.pinned : item.isPinned ? 'left' : undefined,
  };
}

/** The server's aggregate vocabulary (`avg`, not the grid's `average`). */
const toServerAggregate = (value: AggregateType | undefined): string | null => {
  if (!value || value === 'none') return null;
  return value === 'average' ? 'avg' : value;
};

/**
 * G-11: the save payload. Every persistable column, in the order the grid shows
 * them: `sortOrder` is the column's index, `isPinned` its frozen state.
 */
export function buildColumnAccessSave<T extends SettingsColumn>(
  gridId: string,
  columns: readonly T[],
  aggregates: ReadonlyMap<string, AggregateType>,
): SaveGridColumnAccessDto {
  return {
    gridId,
    columns: columns
      .filter((column) => isPersistableColumn(column.field))
      .map((column, index) => ({
        field: column.field,
        allowedToView: column.visible !== false,
        width: column.width || DEFAULT_WIDTH,
        sortOrder: index,
        aggregateType: toServerAggregate(aggregates.get(column.field)),
        isPinned: column.pinned === 'left',
        // The grid has no per-user label editor; null inherits the default.
        displayName: null,
      })),
  };
}

/** A stable fingerprint of what would be saved, to skip saves that change nothing. */
export const settingsFingerprint = <T extends SettingsColumn>(
  columns: readonly T[],
  aggregates: ReadonlyMap<string, AggregateType>,
): string => JSON.stringify(buildColumnAccessSave('', columns, aggregates).columns);

/**
 * G-11: the grid reports its full column list whenever the user reorders,
 * pins, resizes or hides a column. Apply all of it — order and pinning as well
 * as visibility and width (BackOffice applied only the last two).
 *
 * Updates for fields the settings do not know (the synthetic actions column)
 * are ignored; known columns the update does not mention keep their relative
 * order after the ones it does.
 */
export function applyColumnUpdates<T extends SettingsColumn>(
  prev: readonly T[],
  updates: ReadonlyArray<Partial<SettingsColumn> & { field?: string; pinned?: unknown }>,
): T[] {
  const byField = new Map(prev.map((column) => [column.field, column]));
  const seen = new Set<string>();
  const result: T[] = [];

  for (const update of updates) {
    if (!update?.field || seen.has(update.field)) continue;
    const column = byField.get(update.field);
    if (!column) continue;
    seen.add(update.field);
    result.push({
      ...column,
      ...(update.visible !== undefined ? { visible: update.visible } : {}),
      ...(update.width !== undefined ? { width: update.width } : {}),
      // Present-but-undefined means "unpinned" (the grid writes
      // `pinned: undefined` when a column is unpinned); absent means unchanged.
      ...('pinned' in update ? { pinned: update.pinned === 'left' || update.pinned === true ? ('left' as const) : undefined } : {}),
    });
  }
  for (const column of prev) {
    if (!seen.has(column.field)) result.push(column);
  }

  const unchanged = result.length === prev.length && result.every((column, i) => shallowEqualColumn(column, prev[i]));
  return unchanged ? (prev as T[]) : result;
}

const shallowEqualColumn = (a: SettingsColumn, b: SettingsColumn): boolean =>
  a === b ||
  (a.field === b.field && a.visible === b.visible && a.width === b.width && a.pinned === b.pinned && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => (a as any)[key] === (b as any)[key]));
