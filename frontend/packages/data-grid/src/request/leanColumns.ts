import type { Column } from "../types/grid"

/**
 * WEB-316. Works out which columns a server-side grid should ask for.
 *
 * Grid endpoints return every column of the underlying view regardless of how
 * many the user has visible — on the Item List that is 120 columns shipped to
 * display roughly 15, on first load, on every filter keystroke and on every
 * infinite-scroll page. The grid already knows the answer (per-user visibility
 * from `useGridSettings`, minus whatever `useColumnAccessFilter` revoked), so
 * it just has to say so.
 *
 * Returns a comma-separated string rather than an array on purpose: the result
 * goes into the request payload and into the dependencies of every fetch, and a
 * fresh array identity on each render would re-fetch the grid in a loop.
 *
 * @param columns        the grid's columns, already filtered for visibility and access
 * @param requiredFields fields the page reads off a row even when the column is
 *                       hidden or doesn't exist — row id, action handlers, cell
 *                       renderers that look at a sibling field
 * @returns the list to send, or undefined for "no selection, send everything"
 */
export function buildRequestedColumns(
  columns: Pick<Column, "field" | "visible" | "dataType">[],
  requiredFields?: string[]
): string | undefined {
  const rendered = columns
    .filter(
      (col) =>
        col.visible !== false &&
        // Not a data column — the grid synthesises it.
        col.dataType !== "actions" &&
        // Placeholder columns the skeleton renders before the real ones resolve.
        !col.field.startsWith("__")
    )
    .map((col) => col.field)

  // Required fields first: they are the ones a visible-columns-only request
  // would drop, and leading with them keeps the request readable in the
  // Network tab.
  const fields = Array.from(
    new Set([...(requiredFields ?? []), ...rendered].filter((field) => field && field.trim() !== ""))
  )

  return fields.length > 0 ? fields.join(",") : undefined
}
