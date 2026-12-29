/**
 * CSV export.
 *
 * Relocated from `gridUtils.ts`. The quoting rules matter more than they
 * look: a product note containing a comma, a quote or a newline must survive a
 * round trip into Excel, and the BOM is what stops Excel mangling non-ASCII
 * names. H-2: every field is formula-safe (see csvSafe.ts).
 */
import type { Column } from '@medicore/data-grid';
import { csvField } from './csvSafe';

export { csvField, neutralizeFormula } from './csvSafe';

const CSV_BOM = "\uFEFF"

/** The words the cell shows, for a column that has some; the stored value otherwise. */
const cellValue = (col: Column, row: any): unknown => {
  const value = row[col.field]
  return col.exportText && value !== null && value !== undefined ? col.exportText(value, row) : value
}

/** RFC 4180 specifies CRLF between records. */
const CSV_LINE_BREAK = "\r\n"

/**
 * The file's text: UTF-8 BOM, a header row, one row per record, CRLF between
 * records. Pure, so the quoting and formula rules are testable without a download.
 */
export const buildCsvContent = (data: any[], columns?: Column[]): string => {
  const headerRow = columns
    ? columns.map((col) => csvField(col.headerName))
    : data.length > 0
      ? Object.keys(data[0]).map(csvField)
      : []

  const dataRows = data.map((row) =>
    columns
      ? columns.map((col) => csvField(cellValue(col, row)))
      : Object.values(row).map(csvField)
  )

  // CRLF line endings per RFC 4180, and a U+FEFF BOM so Excel detects UTF-8.
  return CSV_BOM + [headerRow, ...dataRows].map((cells) => cells.join(",")).join(CSV_LINE_BREAK)
}

/**
 * Export data to CSV (RFC 4180, UTF-8 with BOM).
 *
 * The BOM is what makes Excel read the file as UTF-8 — without it Arabic,
 * Urdu and any other non-ASCII text is mojibake when opened. Other tools
 * either honour the BOM or strip it, so it is the portable choice.
 *
 * NOTE: long numeric barcodes are still mangled by Excel when opening ANY csv
 * (leading zeros dropped, >15 digits pushed into scientific notation) — that is
 * inherent to the format, not to this writer. Excel export writes them as text
 * cells and is the right choice when barcode fidelity matters.
 */
export const exportToCSV = (
  data: any[],
  filename: string,
  columns?: Column[]
): void => {
  if (!data.length && !columns) return

  const csvContent = buildCsvContent(data, columns)

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
  const link = document.createElement("a")

  if (link.download !== undefined) {
    const url = URL.createObjectURL(blob)
    link.setAttribute("href", url)
    link.setAttribute("download", `${filename}.csv`)
    link.style.visibility = "hidden"
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    // Release the blob. Without this the browser holds the entire CSV in memory
    // until the page is reloaded — every export leaking another copy.
    URL.revokeObjectURL(url)
  }
}

/** Export to CSV with only the selected columns. */
export const exportToCSVWithColumns = (
  data: any[],
  filename: string,
  columns: Column[],
  selectedFields: string[]
): void => {
  const filteredColumns = columns.filter(
    (col) => selectedFields.includes(col.field) && col.field !== "actions" && col.dataType !== "actions"
  )
  exportToCSV(data, filename, filteredColumns)
}
