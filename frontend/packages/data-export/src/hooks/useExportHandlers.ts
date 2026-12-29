import { useCallback, useMemo, useState, type RefObject } from "react"
import { useExportNotification, type ExportType } from "../ExportNotification"
import type { Column, PDFExportOptions } from "@medicore/data-grid"
import { getGridExportFetcher, useGridAdapters } from "@medicore/data-grid"
import { exportToCSV } from "../formats/csv"
import { exportToExcel } from "../formats/excel"
import { exportToPDF, generatePDFBlob } from "../formats/pdf"
import { buildPrintDocument, printCellText } from "../print/printDocument"
import { describeError } from "../errors"
import { FETCHING, NOTHING_TO_EXPORT, NOTHING_TO_PRINT, failedText, makingText, printerRefusedText } from "../words"

interface UseExportHandlersOptions {
  columns: Column[]
  gridDataRef: RefObject<any[]>
  fetchAllData: () => Promise<any[]>
  /**
   * Grid whose current filters/sort the export should honour. When given, the
   * export uses the fetcher ServerGrid publishes for that grid — which builds
   * the request from the live filter state — instead of `fetchAllData`.
   *
   * `fetchAllData` is kept as the fallback for grids that aren't server-side or
   * have no gridId, but note that the page-level implementations of it do NOT
   * carry the filters (WEB-319), so passing gridId is what makes an export
   * match what the user is looking at.
   */
  gridId?: string
  filename: string
  pdfOptions?: PDFExportOptions
  /** Routes printing through the print agent when the host provides one. */
  documentType?: string
}

interface ExportHandlers {
  handleExportCSV: (exportAll: boolean) => Promise<void>
  handleExportPDF: (exportAll: boolean) => Promise<void>
  handleExportExcel: (exportAll: boolean) => Promise<void>
  handlePrint: (printAll: boolean) => Promise<void>
  isExporting: boolean
  isPrinting: boolean
}

export const useExportHandlers = ({
  columns,
  gridDataRef,
  fetchAllData,
  gridId,
  filename,
  pdfOptions,
  documentType,
}: UseExportHandlersOptions): ExportHandlers => {
  const adapters = useGridAdapters()
  const [isExporting, setIsExporting] = useState(false)
  const [isPrinting, setIsPrinting] = useState(false)
  const { startExport, updateExport, completeExport, failExport } = useExportNotification()

  // Columns the server marks `exportable: false` never leave the app.
  const exportColumns = useMemo(() => columns.filter((col) => col.exportable !== false), [columns])

  const executeExport = useCallback(async (
    type: ExportType,
    exportAll: boolean,
    exportFn: (data: any[]) => void
  ) => {
    const notificationId = startExport(type)
    setIsExporting(true)

    try {
      updateExport(notificationId, "fetching", FETCHING)

      const fetchAll = getGridExportFetcher(gridId) ?? fetchAllData
      const data = exportAll ? await fetchAll() : (gridDataRef.current || [])

      if (data.length === 0) {
        failExport(notificationId, NOTHING_TO_EXPORT)
        return
      }

      updateExport(notificationId, "generating", makingText(type, data.length), data.length)

      // Small delay to show the generating state
      await new Promise(resolve => setTimeout(resolve, 100))

      exportFn(data)

      completeExport(notificationId, data.length)
    } catch (error) {
      console.error(`Export ${type} error:`, describeError(error))
      failExport(notificationId, failedText(type, error))
    } finally {
      setIsExporting(false)
    }
  }, [startExport, updateExport, completeExport, failExport, fetchAllData, gridId, gridDataRef])

  const handleExportCSV = useCallback(async (exportAll: boolean) => {
    await executeExport("csv", exportAll, (data) => {
      exportToCSV(data, filename, exportColumns)
    })
  }, [executeExport, filename, exportColumns])

  const handleExportPDF = useCallback(async (exportAll: boolean) => {
    await executeExport("pdf", exportAll, (data) => {
      exportToPDF(data, filename, exportColumns, pdfOptions)
    })
  }, [executeExport, filename, exportColumns, pdfOptions])

  const handleExportExcel = useCallback(async (exportAll: boolean) => {
    await executeExport("excel", exportAll, (data) => {
      exportToExcel(data, filename, exportColumns)
    })
  }, [executeExport, filename, exportColumns])

  const handlePrint = useCallback(async (printAll: boolean) => {
    const notificationId = startExport("print")
    setIsPrinting(true)

    try {
      updateExport(notificationId, "fetching", FETCHING)

      const fetchAll = getGridExportFetcher(gridId) ?? fetchAllData
      const data = printAll ? await fetchAll() : (gridDataRef.current || [])

      if (data.length === 0) {
        failExport(notificationId, NOTHING_TO_PRINT)
        return
      }

      updateExport(notificationId, "generating", makingText("print", data.length), data.length)

      if (documentType && adapters.print) {
        try {
          const visibleFields = exportColumns.filter(c => c.visible !== false).map(c => c.field)
          const pdfBlob = generatePDFBlob(data, exportColumns, visibleFields, pdfOptions)
          const buffer = await pdfBlob.arrayBuffer()
          const agentOutcome = await adapters.print.print({
            documentType,
            contentType: "pdf",
            payload: buffer,
            jobName: filename,
          })
          if (agentOutcome.agentUsed && agentOutcome.result?.success) {
            completeExport(notificationId, data.length)
            return
          }
          if (agentOutcome.agentUsed && !agentOutcome.result?.success) {
            failExport(notificationId, printerRefusedText(agentOutcome.error))
            return
          }
        } catch (agentErr) {
          console.warn("Print agent path failed, falling back to browser print", describeError(agentErr))
        }
      }

      const visibleColumns = exportColumns.filter(col => col.visible !== false)
      const headers = visibleColumns.map(col => col.headerName)

      // Build rows
      const rows = data.map(item =>
        visibleColumns.map(col => printCellText(col, item[col.field], item))
      )

      const title = pdfOptions?.title || filename.replace(/-/g, " ").replace(/\b\w/g, l => l.toUpperCase())
      const orientation = pdfOptions?.orientation === "landscape" ? "landscape" : "portrait"

      // G-8: title, headers and every cell are HTML-escaped by the builder.
      const html = buildPrintDocument({ title, headers, rows, orientation, layout: "frame" })

      const iframe = document.createElement("iframe")
      iframe.setAttribute("aria-hidden", "true")
      iframe.style.position = "fixed"
      iframe.style.right = "0"
      iframe.style.bottom = "0"
      iframe.style.width = "0"
      iframe.style.height = "0"
      iframe.style.border = "0"
      iframe.srcdoc = html

      const cleanup = () => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
      }

      iframe.onload = () => {
        const win = iframe.contentWindow
        if (!win) {
          failExport(notificationId, failedText("print", null))
          cleanup()
          return
        }
        win.onafterprint = cleanup
        win.focus()
        win.print()
        completeExport(notificationId, data.length)
        setTimeout(cleanup, 10000)
      }

      document.body.appendChild(iframe)

    } catch (error) {
      console.error("Print error:", describeError(error))
      failExport(notificationId, failedText("print", error))
    } finally {
      setIsPrinting(false)
    }
  }, [startExport, updateExport, completeExport, failExport, fetchAllData, gridId, gridDataRef, exportColumns, filename, pdfOptions, documentType, adapters])

  return {
    handleExportCSV,
    handleExportPDF,
    handleExportExcel,
    handlePrint,
    isExporting,
    isPrinting,
  }
}

export default useExportHandlers
