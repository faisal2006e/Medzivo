import type { ExportFilter } from "./ExportModal"

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The day a date falls on where the reader is, yyyy-MM-dd. (`toISOString` says the day in London.) */
export const localDay = (date: Date): string =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")

/** The same for a value of a row or a filter. A plain day is that day everywhere. */
const dayOf = (value: unknown): string | null => {
  if (typeof value === "string" && DAY.test(value)) return value
  const date = new Date(value as string | number | Date)
  return isNaN(date.getTime()) ? null : localDay(date)
}

const isInRange = (value: unknown, from: unknown, to: unknown): boolean => {
  // A row without this date is kept: a summary has none of its own, and the
  // server has already held it to the days that were asked for.
  const day = value ? dayOf(value) : null
  if (!day) return true
  const first = from ? dayOf(from) : null
  const last = to ? dayOf(to) : null
  return (!first || day >= first) && (!last || day <= last)
}

/** Whether a row passes everything chosen in the export dialog. */
export const passesFilters = (
  row: Record<string, unknown>,
  filters: readonly ExportFilter[] | undefined,
  chosen: Record<string, any>
): boolean =>
  (filters ?? []).every(({ type, field }) => {
    if (type === "dateRange") return isInRange(row[field], chosen[`${field}_from`], chosen[`${field}_to`])
    const wanted = chosen[field]
    if (!wanted) return true
    return type === "select"
      ? String(row[field]) === String(wanted)
      : String(row[field] || "").toLowerCase().includes(String(wanted).toLowerCase())
  })

/** The last seven days, unless the screen starts with other ones. */
export const defaultRange = (filter: ExportFilter): { from: string; to: string } => {
  const today = new Date()
  const weekAgo = new Date(today)
  weekAgo.setDate(today.getDate() - 7)
  return {
    from: filter.defaultFrom || localDay(weekAgo),
    to: filter.defaultTo || localDay(today),
  }
}
