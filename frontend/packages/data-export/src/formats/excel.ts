/**
 * Excel export. Relocated from `gridUtils.ts`.
 *
 * G-9: `xlsx` is SheetJS 0.20.3 from the SheetJS CDN (the npm registry's
 * `xlsx@0.18.5` carries published CVEs and is no longer maintained there).
 *
 * H-2: every text value is written as a typed STRING cell (`t: "s"`) — never a
 * formula (`f`), because `aoa_to_sheet` only makes a formula from an explicit
 * cell object. A value such as `=HYPERLINK(…)` therefore shows as text in
 * Excel and is not evaluated, so no quote prefix is added (it would alter the
 * data). The regression test pins this.
 */
import * as XLSX from 'xlsx';
import type { Column } from '@medicore/data-grid';
import { gridFormat } from '@medicore/data-grid';

/** Header row + data rows, formatted the way the file shows them. */
export const buildWorksheetData = (data: any[], columns?: Column[]): unknown[][] => {
  // Filter visible columns excluding actions
  const visibleColumns = columns
    ? columns.filter(
        (col) =>
          col.visible !== false &&
          col.field !== "actions" &&
          col.dataType !== "actions"
      )
    : null

  // Prepare headers
  const headers = visibleColumns
    ? visibleColumns.map((col) => col.headerName)
    : data.length > 0 ? Object.keys(data[0]) : []

  // Prepare data rows
  const rows = data.map((row) =>
    visibleColumns
      ? visibleColumns.map((col) => {
          const value = row[col.field]
          if (value === null || value === undefined) return ""
          if (col.exportText) return col.exportText(value, row)
          // Format based on data type
          if (col.dataType === "boolean") {
            return value === 1 || value === true || value === "true" ? "Yes" : "No"
          }
          if (col.dataType === "date" && value) {
            try {
              return gridFormat().date(value)
            } catch {
              return String(value)
            }
          }
          if (col.dataType === "datetime" && value) {
            try {
              return gridFormat().dateTime(value)
            } catch {
              return String(value)
            }
          }
          if (col.dataType === "number" && typeof value === "number") {
            return value
          }
          return String(value)
        })
      : Object.values(row).map((value) => {
          if (value === null || value === undefined) return ""
          return value
        })
  )

  return [headers, ...rows]
}

/** The workbook for `data`: one "Data" sheet with auto-sized columns. */
export const buildWorkbook = (data: any[], columns?: Column[]): XLSX.WorkBook => {
  const wsData = buildWorksheetData(data, columns)
  const [headers, ...rows] = wsData as [string[], ...unknown[][]]

  // Create workbook and worksheet
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(wsData)

  // Auto-size columns based on content
  const colWidths = headers.map((header, idx) => {
    let maxLen = String(header).length
    rows.forEach((row) => {
      const cellValue = row[idx]
      const len = cellValue ? String(cellValue).length : 0
      if (len > maxLen) maxLen = len
    })
    return { wch: Math.min(maxLen + 2, 50) } // Cap at 50 characters width
  })
  ws["!cols"] = colWidths

  // Add worksheet to workbook
  XLSX.utils.book_append_sheet(wb, ws, "Data")
  return wb
}

export const exportToExcel = (
  data: any[],
  filename: string,
  columns?: Column[]
): void => {
  if (!data.length && !columns) return

  // Generate and download the file
  XLSX.writeFile(buildWorkbook(data, columns), `${filename}.xlsx`)
}

/** Export to Excel with only the selected columns. */
export const exportToExcelWithColumns = (
  data: any[],
  filename: string,
  columns: Column[],
  selectedFields: string[]
): void => {
  const filteredColumns = columns.filter(
    (col) => selectedFields.includes(col.field) && col.field !== "actions" && col.dataType !== "actions"
  )
  exportToExcel(data, filename, filteredColumns)
}
