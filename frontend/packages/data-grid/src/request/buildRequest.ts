import type { RequestFilter } from './filters';

/**
 * The single request-payload builder for every grid fetch — page, refresh and
 * export. Four near-identical copies existed in BackOffice and had drifted;
 * anything that changes the request shape has exactly one place to change.
 */

export interface GridSortState {
  field: string;
  direction: 'asc' | 'desc';
}

export interface BuildRequestPayloadInput {
  startRow: number;
  endRow: number;
  /** G-10: null / undefined means "no sort": no `sortColumn` is sent and the server applies its default. */
  sort?: GridSortState | null;
  filters: readonly RequestFilter[];
  /** WEB-316: CSV of the columns to return. Undefined sends none (the server returns every column). */
  requestedColumns?: string;
  /** Request-specific extras (dates, an export's own column list). Override `requestedColumns`. */
  extra?: Record<string, unknown>;
  /** The page's own grid parameters (`locationId`, …). */
  additionalParams?: Record<string, unknown>;
}

export function buildRequestPayload({
  startRow,
  endRow,
  sort,
  filters,
  requestedColumns,
  extra,
  additionalParams,
}: BuildRequestPayloadInput): Record<string, unknown> {
  return {
    startRow,
    endRow,
    // G-10: never a hard-coded default. A grid without a sort sends no
    // `sortColumn` at all — `id` is not sortable on every grid, and the server
    // answered the old default with 400.
    ...(sort?.field ? { sortColumn: sort.field, sortDirection: sort.direction === 'desc' ? 'desc' : 'asc' } : {}),
    filters: filters.length > 0 ? JSON.stringify(filters) : null,
    // Before `extra`, so an export can override it with its own (usually
    // narrower) selection.
    ...(requestedColumns ? { columns: requestedColumns } : {}),
    ...extra,
    ...additionalParams,
  };
}

/** The server's export cap when the column-access response does not state one (docs/11 § 0.1). */
export const DEFAULT_MAX_EXPORT_ROWS = 50_000;

/** `maxExportRows` from the column-access response, or the documented default. */
export function resolveMaxExportRows(access?: { maxExportRows?: number | null } | null): number {
  const value = access?.maxExportRows;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_MAX_EXPORT_ROWS;
}

/**
 * G-1: the row window of an "export everything" request.
 *
 * The export used to ask for `endRow=1000000` — five thousand times the page
 * cap — and the server rejected it, so every "export all" failed. An export
 * now says so (`export=true`, which raises the cap and checks the export
 * permission) and asks for exactly the cap it was given.
 */
export function exportWindow(maxExportRows: number): { startRow: number; endRow: number; export: true } {
  return { startRow: 0, endRow: maxExportRows, export: true };
}

/**
 * The payload of an export request: the grid's live filters, sort, columns and
 * parameters, with the export window applied last so nothing can widen it.
 */
export function buildExportRequestPayload(
  input: Omit<BuildRequestPayloadInput, 'startRow' | 'endRow'>,
  maxExportRows: number,
): Record<string, unknown> {
  const window = exportWindow(maxExportRows);
  return { ...buildRequestPayload({ ...input, startRow: window.startRow, endRow: window.endRow }), ...window };
}

/** True when an export returned the cap and the filters match more rows than that. */
export function isExportTruncated(recordsFiltered: unknown, maxExportRows: number): boolean {
  return typeof recordsFiltered === 'number' && recordsFiltered > maxExportRows;
}
