/**
 * PDF export. Relocated verbatim from `gridUtils.ts`.
 *
 * `PDFExportOptions` lives in @medicore/data-grid because the grid's own
 * toolbar needs the type; the implementation lives here because the grid must
 * not carry a PDF dependency.
 */
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Column, PDFExportOptions } from '@medicore/data-grid';
import { gridFormat } from '@medicore/data-grid';

export type { PDFExportOptions };

export const exportToPDF = (
  data: any[],
  filename: string,
  columns?: Column[],
  options?: PDFExportOptions
): void => {
  if (!data.length && !columns) return

  const {
    title = "Data Export",
    subtitle = "",
    includeDate = true,
    headerColor = "#1e40af",
    alternateRowColor = "#f8fafc",
  } = options || {}

  // Filter visible columns and exclude action columns
  const visibleColumns = columns
    ? columns.filter(
        (col) =>
          col.visible !== false &&
          col.field !== "actions" &&
          col.dataType !== "actions"
      )
    : (data.length > 0 ? Object.keys(data[0]) : []).map((key) => ({
        field: key,
        headerName: key,
        width: 100,
        visible: true as const,
        sortable: true,
        filterable: true,
        dataType: "string" as const,
      }))

  // Prepare headers (full names)
  const headers = visibleColumns.map((col) => col.headerName)

  // Prepare data rows with full values
  const rows = data.map((row) =>
    visibleColumns.map((col) => {
      const value = row[col.field]
      if (value === null || value === undefined) return ""
      if ("exportText" in col && col.exportText) return col.exportText(value, row)

      // Format based on data type
      if (col.dataType === "boolean") {
        return value === 1 || value === true || value === "true" ? "Yes" : "No"
      } else if (col.dataType === "date" && value) {
        // The host's formats: a printed report reads the way the clinic writes dates.
        return gridFormat().date(value)
      } else if (col.dataType === "datetime" && value) {
        return gridFormat().dateTime(value)
      } else if (col.dataType === "number" && typeof value === "number") {
        return gridFormat().number(value)
      }
      return String(value)
    })
  )

  // Calculate minimum column width needed for each column based on content
  const fontSize = 7 // Slightly smaller font for more columns
  const charWidthMm = 1.6 // Approximate mm per character at font size 7
  const cellPaddingMm = 3 // Padding on each side
  const minColWidth = 15 // Minimum column width in mm

  const columnWidths: number[] = visibleColumns.map((col, idx) => {
    // Find the max length of content in this column (header + all data cells)
    let maxLen = headers[idx].length
    rows.forEach(row => {
      const cellLen = String(row[idx]).length
      if (cellLen > maxLen) maxLen = cellLen
    })
    // Calculate width: characters * charWidth + padding
    const calculatedWidth = maxLen * charWidthMm + (cellPaddingMm * 2)
    return Math.max(calculatedWidth, minColWidth)
  })

  // Calculate total table width
  const totalTableWidth = columnWidths.reduce((sum, w) => sum + w, 0)

  // Add margins
  const marginLeft = 10
  const marginRight = 10
  const totalPageWidth = totalTableWidth + marginLeft + marginRight + 10 // Extra buffer

  // Set page height (A4 landscape height)
  const pageHeight = 210

  // Create PDF with custom width to fit all columns
  // jsPDF format: [width, height] in mm
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: [totalPageWidth, pageHeight],
  })

  const pageWidth = doc.internal.pageSize.getWidth()
  const actualPageHeight = doc.internal.pageSize.getHeight()

  // Add title
  doc.setFontSize(14)
  doc.setTextColor(33, 37, 41)
  doc.text(title, marginLeft, 12)

  // Add subtitle and date on same line
  let yPosition = 12
  if (subtitle) {
    doc.setFontSize(9)
    doc.setTextColor(108, 117, 125)
    doc.text(subtitle, marginLeft, yPosition + 6)
    yPosition += 6
  }

  if (includeDate) {
    doc.setFontSize(8)
    doc.setTextColor(108, 117, 125)
    const dateText = `Generated: ${gridFormat().dateTime(new Date())}`
    doc.text(dateText, pageWidth - marginRight - doc.getTextWidth(dateText), 12)
  }

  yPosition += 8

  // Convert hex color to RGB
  const hexToRgb = (hex: string): [number, number, number] => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    return result
      ? [
          parseInt(result[1], 16),
          parseInt(result[2], 16),
          parseInt(result[3], 16),
        ]
      : [59, 130, 246]
  }

  // Generate table using autoTable with calculated column widths
  autoTable(doc, {
    head: [headers],
    body: rows,
    startY: yPosition,
    theme: "striped",
    styles: {
      fontSize: fontSize,
      cellPadding: 2,
      overflow: "linebreak",
      halign: "left",
      valign: "middle",
      lineWidth: 0.1,
    },
    headStyles: {
      fillColor: hexToRgb(headerColor),
      textColor: [255, 255, 255],
      fontStyle: "bold",
      halign: "center",
      fontSize: fontSize,
      cellPadding: 2,
    },
    alternateRowStyles: {
      fillColor: hexToRgb(alternateRowColor),
    },
    columnStyles: columnWidths.reduce((acc, width, index) => {
      acc[index] = {
        cellWidth: width,
        halign: visibleColumns[index].dataType === "number" ? "right" : "left",
      }
      return acc
    }, {} as { [key: number]: { cellWidth: number; halign: "right" | "left" | "center" } }),
    margin: { top: 10, right: marginRight, bottom: 15, left: marginLeft },
    tableWidth: "auto",
  })

  // Add page numbers after table is fully rendered (so total page count is known)
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    doc.setFontSize(8)
    doc.setTextColor(150)
    doc.text(
      `Page ${i} of ${totalPages} | Total Records: ${data.length}`,
      marginLeft,
      actualPageHeight - 8
    )
  }

  // Save the PDF
  doc.save(`${filename}.pdf`)
}

/**
 * Generate a PDF as a Blob at standard page sizes (A4/Letter).
 * Used for PDF preview and download in the ExportModal.
 * Unlike exportToPDF which creates dynamic-width pages, this scales columns
 * proportionally to fit within standard page dimensions.
 */
export const generatePDFBlob = (
  data: any[],
  allColumns: Column[],
  selectedColumnFields: string[],
  options?: PDFExportOptions & {
    orientation?: "portrait" | "landscape"
    pageSize?: "a3" | "a4" | "a5" | "letter" | "legal"
  }
): Blob => {
  const {
    title = "Data Export",
    subtitle = "",
    orientation = "landscape",
    pageSize = "a4",
    includeDate = true,
    headerColor = "#1e40af",
    alternateRowColor = "#f8fafc",
    repeatColumns = 0,
  } = options || {}

  // Filter to selected columns only
  const visibleColumns = allColumns.filter(
    (col) =>
      selectedColumnFields.includes(col.field) &&
      col.field !== "actions" &&
      col.dataType !== "actions"
  )

  if (visibleColumns.length === 0) {
    // No columns selected — return minimal valid PDF
    const doc = new jsPDF({ orientation, unit: "mm", format: pageSize })
    doc.setFontSize(12)
    doc.text("No columns selected", 20, 30)
    return doc.output("blob")
  }

  // Prepare headers
  const headers = visibleColumns.map((col) => col.headerName)

  // Prepare data rows
  const rows = data.map((row) =>
    visibleColumns.map((col) => {
      const value = row[col.field]
      if (value === null || value === undefined) return ""
      if (col.exportText) return col.exportText(value, row)
      if (col.dataType === "boolean") {
        return value === 1 || value === true || value === "true" ? "Yes" : "No"
      } else if (col.dataType === "date" && value) {
        return gridFormat().date(value)
      } else if (col.dataType === "datetime" && value) {
        return gridFormat().dateTime(value)
      } else if (col.dataType === "number" && typeof value === "number") {
        return gridFormat().number(value)
      }
      return String(value)
    })
  )

  // Create PDF with standard page size
  const doc = new jsPDF({ orientation, unit: "mm", format: pageSize })
  const pageWidth = doc.internal.pageSize.getWidth()
  const actualPageHeight = doc.internal.pageSize.getHeight()
  const marginLeft = 10
  const marginRight = 10
  const availableWidth = pageWidth - marginLeft - marginRight

  // Calculate preferred column widths
  const fontSize = 7
  const charWidthMm = 1.6
  const cellPaddingMm = 3
  const minColWidth = 12

  const preferredWidths = visibleColumns.map((col, idx) => {
    let maxLen = headers[idx].length
    rows.forEach(row => {
      const cellLen = String(row[idx]).length
      if (cellLen > maxLen) maxLen = cellLen
    })
    return Math.max(maxLen * charWidthMm + (cellPaddingMm * 2), minColWidth)
  })

  const totalPreferred = preferredWidths.reduce((sum, w) => sum + w, 0)

  const hexToRgb = (hex: string): [number, number, number] => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    return result
      ? [parseInt(result[1], 16), parseInt(result[2], 16), parseInt(result[3], 16)]
      : [59, 130, 246]
  }

  /** Render the title + subtitle + "Generated:" header on the current PDF page.
   *  Returns the y-position where the table body should start. */
  const renderHeader = (): number => {
    doc.setFontSize(14)
    doc.setTextColor(33, 37, 41)
    doc.text(title, marginLeft, 12)

    let y = 12
    if (subtitle) {
      doc.setFontSize(9)
      doc.setTextColor(108, 117, 125)
      doc.text(subtitle, marginLeft, y + 6)
      y += 6
    }

    if (includeDate) {
      doc.setFontSize(8)
      doc.setTextColor(108, 117, 125)
      const dateText = `Generated: ${gridFormat().dateTime(new Date())}`
      doc.text(dateText, pageWidth - marginRight - doc.getTextWidth(dateText), 12)
    }

    return y + 8
  }

  /** Render a single autoTable for the given subset of columns (by their index into
   *  `visibleColumns`). Used both by the single-page path and the horizontal-pagination
   *  path; in the latter we call this once per column chunk. */
  const renderTable = (columnIndices: number[], yStart: number) => {
    const chunkCols = columnIndices.map((i) => visibleColumns[i])
    const chunkHeaders = columnIndices.map((i) => headers[i])
    const chunkPreferred = columnIndices.map((i) => preferredWidths[i])
    const chunkPreferredTotal = chunkPreferred.reduce((a, b) => a + b, 0)
    // Scale this chunk's preferred widths to exactly fill availableWidth.
    const chunkWidths = chunkPreferred.map((w) =>
      Math.max((w / chunkPreferredTotal) * availableWidth, minColWidth)
    )
    const chunkRows = rows.map((row) => columnIndices.map((i) => row[i]))

    autoTable(doc, {
      head: [chunkHeaders],
      body: chunkRows,
      startY: yStart,
      theme: "striped",
      styles: {
        fontSize: fontSize,
        cellPadding: 2,
        overflow: "linebreak",
        halign: "left",
        valign: "middle",
        lineWidth: 0.1,
      },
      headStyles: {
        fillColor: hexToRgb(headerColor),
        textColor: [255, 255, 255],
        fontStyle: "bold",
        halign: "center",
        fontSize: fontSize,
        cellPadding: 2,
      },
      alternateRowStyles: {
        fillColor: hexToRgb(alternateRowColor),
      },
      columnStyles: chunkWidths.reduce((acc, width, index) => {
        acc[index] = {
          cellWidth: width,
          halign: chunkCols[index].dataType === "number" ? "right" : "left",
        }
        return acc
      }, {} as { [key: number]: { cellWidth: number; halign: "right" | "left" | "center" } }),
      margin: { top: 10, right: marginRight, bottom: 15, left: marginLeft },
      tableWidth: availableWidth,
    })
  }

  // Decide between single-table layout (legacy) and horizontal pagination.
  //
  // Horizontal pagination triggers when:
  //   - the caller asked for it (`repeatColumns > 0`), AND
  //   - the natural / preferred total table width exceeds the page's available width.
  //
  // Without horizontal pagination we'd squeeze 40+ pivot columns into a single page width
  // — each cell becomes so narrow that values clip and headers wrap to 3-4 lines.
  const needsHorizontalPagination =
    repeatColumns > 0 &&
    repeatColumns < visibleColumns.length &&
    totalPreferred > availableWidth

  const yPosition = renderHeader()

  if (!needsHorizontalPagination) {
    // Single-page layout — all columns proportionally scaled to fit (legacy behavior).
    renderTable(
      visibleColumns.map((_, i) => i),
      yPosition
    )
  } else {
    // Horizontal pagination: keep the first `repeatColumns` columns on every page,
    // chunk the remaining data columns into groups that fit the page width.
    const stickyIdx = Array.from({ length: repeatColumns }, (_, i) => i)
    const stickyWidth = stickyIdx.reduce((sum, i) => sum + preferredWidths[i], 0)

    // Reserve a chunk of the page for the sticky columns. The data columns share whatever
    // is left over. Cap sticky at ~45% of the page so very wide identity columns can't
    // starve the data columns. If the cap kicks in, sticky columns will scale-down inside
    // renderTable (each renderTable call rescales its chunk to availableWidth).
    const stickyCap = availableWidth * 0.45
    const usableForData = availableWidth - Math.min(stickyWidth, stickyCap)

    // Build chunks of data column indices that each fit `usableForData`.
    const dataIdx: number[] = []
    for (let i = repeatColumns; i < visibleColumns.length; i++) dataIdx.push(i)

    const chunks: number[][] = []
    let current: number[] = []
    let curWidth = 0
    for (const idx of dataIdx) {
      const w = preferredWidths[idx]
      if (curWidth + w > usableForData && current.length > 0) {
        chunks.push(current)
        current = []
        curWidth = 0
      }
      current.push(idx)
      curWidth += w
    }
    if (current.length) chunks.push(current)

    chunks.forEach((chunkDataIdx, i) => {
      const yStart = i === 0 ? yPosition : (doc.addPage(), renderHeader())
      renderTable([...stickyIdx, ...chunkDataIdx], yStart)
    })
  }

  // Add page numbers after table is fully rendered (so total page count is known)
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    doc.setFontSize(8)
    doc.setTextColor(150)
    doc.text(
      `Page ${i} of ${totalPages} | Total Records: ${data.length}`,
      marginLeft,
      actualPageHeight - 8
    )
  }

  return doc.output("blob")
}

/**
 * Export to CSV with only selected columns
 */
