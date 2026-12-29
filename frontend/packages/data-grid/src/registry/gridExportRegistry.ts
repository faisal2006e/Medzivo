/**
 * Registry of "fetch every row matching what the grid is currently showing"
 * functions, keyed by gridId.
 *
 * WHY THIS EXISTS
 * ---------------
 * Export lives on the page toolbar, but the filter/sort state lives inside
 * ServerGrid. Each page therefore hand-wrote its own `fetchAllData` for export
 * — and every one of them (75 pages) omitted the filters, so exporting a view
 * filtered to 44 rows produced the entire table instead (WEB-319).
 *
 * ServerGrid already knows how to build the request correctly: it does it for
 * every page fetch, including the filters, header searches, sort and the
 * page-specific `additionalParams`. So instead of duplicating that knowledge in
 * each page, the grid publishes a ready-made fetcher here and the export hooks
 * look it up by gridId.
 *
 * A module-level registry rather than context/props because the Export button
 * and the grid are siblings on the page, with the modal often rendered by the
 * page itself — there is no common provider to hang a context on without
 * touching every page, which is the thing this is avoiding.
 */

/**
 * Fetches ALL rows matching the grid's current filters/sort (not just the
 * loaded page).
 *
 * `columns` (WEB-316) is the set the caller will actually write out — the
 * export dialog's ticked columns, usually narrower than the visible grid. Grids
 * with `leanPayload` forward it to the endpoint so the response carries only
 * those; the rest ignore it and return full rows as before.
 */
export type GridExportFetcher = (
  dateFrom?: string,
  dateTo?: string,
  columns?: string[]
) => Promise<any[]>

const registry = new Map<string, GridExportFetcher>()

/**
 * Called by ServerGrid whenever its filter/sort state changes. Overwrites any
 * previous entry for the same grid, so the registered fetcher always reflects
 * what the user is currently looking at.
 */
export const registerGridExportFetcher = (gridId: string, fetcher: GridExportFetcher): void => {
  if (!gridId) return
  registry.set(gridId, fetcher)
}

/**
 * Called by ServerGrid on unmount. Guarded so a remount that re-registers
 * before the old instance cleans up doesn't drop the live fetcher.
 */
export const unregisterGridExportFetcher = (gridId: string, fetcher: GridExportFetcher): void => {
  if (!gridId) return
  if (registry.get(gridId) === fetcher) registry.delete(gridId)
}

/** Used by the export hooks; undefined when the grid isn't server-side or has no gridId. */
export const getGridExportFetcher = (gridId?: string): GridExportFetcher | undefined =>
  gridId ? registry.get(gridId) : undefined


/**
 * Returns the rows the grid currently has loaded — real data, already in
 * memory. Used to render the export preview with actual values instead of
 * generated placeholders, without paying for a fetch just to open the modal.
 */
export type GridRowsPeek = () => any[]

const rowsPeekRegistry = new Map<string, GridRowsPeek>()

export const registerGridRowsPeek = (gridId: string, peek: GridRowsPeek): void => {
  if (!gridId) return
  rowsPeekRegistry.set(gridId, peek)
}

export const unregisterGridRowsPeek = (gridId: string, peek: GridRowsPeek): void => {
  if (!gridId) return
  if (rowsPeekRegistry.get(gridId) === peek) rowsPeekRegistry.delete(gridId)
}

export const getGridRowsPeek = (gridId?: string): GridRowsPeek | undefined =>
  gridId ? rowsPeekRegistry.get(gridId) : undefined


/**
 * Total number of rows the CURRENT filters match server-side — i.e. exactly how
 * many rows an export would produce. Shown in the export dialog so a user can
 * see the size before starting, and narrow the grid first if it's large.
 * `null` while the grid cannot say: its first rows are on their way, or the
 * last request failed.
 */
export type GridTotalPeek = () => number | null

const totalPeekRegistry = new Map<string, GridTotalPeek>()

export const registerGridTotalPeek = (gridId: string, peek: GridTotalPeek): void => {
  if (!gridId) return
  totalPeekRegistry.set(gridId, peek)
}

export const unregisterGridTotalPeek = (gridId: string, peek: GridTotalPeek): void => {
  if (!gridId) return
  if (totalPeekRegistry.get(gridId) === peek) totalPeekRegistry.delete(gridId)
}

export const getGridTotalPeek = (gridId?: string): GridTotalPeek | undefined =>
  gridId ? totalPeekRegistry.get(gridId) : undefined
