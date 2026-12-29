import React, { useState, useEffect, useId, useMemo, useCallback, useRef } from "react"
import { Calendar, Printer } from "lucide-react"
import Flatpickr from "react-flatpickr"
import "flatpickr/dist/themes/light.css"
import "./calendar.css"
import type { Column, PDFExportOptions } from "@medicore/data-grid"
import { getGridRowsPeek, getGridTotalPeek, gridFormat, useGridAdapters } from "@medicore/data-grid"
import { generatePDFBlob } from "./formats/pdf"
import { exportToCSVWithColumns } from "./formats/csv"
import { exportToExcelWithColumns } from "./formats/excel"
import { useExportNotification, type ExportType } from "./ExportNotification"
import { buildPrintDocument, printCellText } from "./print/printDocument"
import { describeError } from "./errors"
import { defaultRange, localDay, passesFilters } from "./filterRows"
import { ActionButton, CheckRow, Choice, DialogFrame, FIELD, FIELD_LABEL, Glyph, Group, SelectBox, Spinner } from "./controls"
import {
  FETCHING,
  NOTHING_IN_FILTERS,
  NOTHING_TO_EXPORT,
  NOTHING_TO_PRINT,
  PRINT_WINDOW_BLOCKED,
  failedText,
  listNameInSentence,
  makingText,
  printerRefusedText,
  recordsText,
} from "./words"

// All report/list Print jobs from this modal resolve to the single "report"
// printer mapping configured in Printer Settings (/settings/printer-settings).
const PRINT_DOC_TYPE = "report"

// "Print to PDF / Save as PDF" virtual printers — printing to one of these should
// just generate the PDF file silently (no browser print dialog, no Windows
// "Save As" prompt, no print agent needed).
const isPdfPrinter = (name?: string | null): boolean => !!name && /pdf/i.test(name)

// --- Types ---

export interface ExportFilter {
  type: "dateRange" | "select" | "text"
  field: string
  label: string
  defaultFrom?: string
  defaultTo?: string
  options?: { value: string; label: string }[]
  placeholder?: string
}

export interface ExportModalProps {
  isOpen: boolean
  onClose: () => void
  columns: Column[]
  data?: any[]
  fetchData?: (dateFrom?: string, dateTo?: string, columns?: string[]) => Promise<any[]>
  /** Grid whose loaded rows supply the preview (see previewData). */
  gridId?: string
  filters?: ExportFilter[]
  filename?: string
  pdfOptions?: PDFExportOptions
  onBeforeExport?: (data: any[], format: string) => any[]
  renderCustomFilters?: () => React.ReactNode
}

/** `DD/MM/YYYY` → flatpickr's `d/m/Y`. */
const toFlatpickrPattern = (pattern: string): string =>
  pattern.replace(/YYYY|MMM|MM|DD|D/g, (token) =>
    ({ YYYY: "Y", MMM: "M", MM: "m", DD: "d", D: "j" })[token as "YYYY" | "MMM" | "MM" | "DD" | "D"]
  )

// --- What the dialog offers ---

type FileType = Exclude<ExportType, "print">

const FILE_TYPES: { value: FileType; label: string; hint: string }[] = [
  { value: "excel", label: "Excel", hint: "A spreadsheet you can sort, filter and add up." },
  { value: "csv", label: "CSV", hint: "Plain text for loading into another program. To read it yourself, choose Excel." },
  { value: "pdf", label: "PDF", hint: "Pages to read, send or keep on file." },
]

type PageSize = "a3" | "a4" | "a5" | "letter" | "legal"

/** Width and height in mm, standing up. */
const PAGE_SIZES: Record<PageSize, { label: string; mm: [number, number] }> = {
  a3: { label: "A3 (297 × 420 mm)", mm: [297, 420] },
  a4: { label: "A4 (210 × 297 mm)", mm: [210, 297] },
  a5: { label: "A5 (148 × 210 mm)", mm: [148, 210] },
  letter: { label: "Letter (8.5 × 11 in)", mm: [215.9, 279.4] },
  legal: { label: "Legal (8.5 × 14 in)", mm: [215.9, 355.6] },
}

const ORIENTATIONS: { value: "landscape" | "portrait"; label: string }[] = [
  { value: "landscape", label: "Landscape" },
  { value: "portrait", label: "Portrait" },
]

/** A phone's browser has no PDF viewer inside a page; it opens one in a tab of its own. */
const canShowPdfInPage = (): boolean => navigator.pdfViewerEnabled !== false

// --- Component ---

const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  columns,
  data: externalData,
  fetchData,
  gridId,
  filters,
  filename = "export",
  pdfOptions,
  onBeforeExport,
  renderCustomFilters,
}) => {
  // State
  const adapters = useGridAdapters()
  const [filterValues, setFilterValues] = useState<Record<string, any>>({})
  const [selectedColumns, setSelectedColumns] = useState<Set<string>>(new Set())
  const [fileType, setFileType] = useState<FileType>("excel")
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("landscape")
  const [pageSize, setPageSize] = useState<PageSize>("a4")
  const [isExporting, setIsExporting] = useState(false)
  // Which of the two buttons is at work, so that one shows it.
  const [running, setRunning] = useState<"export" | "print" | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)
  const fieldId = useId()
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  // Only ever written: kept from the source for a future "generating" indicator.
  const [, setIsGeneratingPreview] = useState(false)
  const prevBlobUrlRef = useRef<string | null>(null)
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const filterValuesRef = useRef<Record<string, any>>({})
  const selectedColumnsRef = useRef<Set<string>>(new Set())
  const { startExport, updateExport, completeExport, failExport } = useExportNotification()

  // Keep refs in sync with state so async callbacks always read latest values
  useEffect(() => { filterValuesRef.current = filterValues }, [filterValues])
  useEffect(() => { selectedColumnsRef.current = selectedColumns }, [selectedColumns])

  // Get available (non-action) columns. A column the server marks
  // `exportable: false` is not offered.
  const availableColumns = useMemo(
    () =>
      columns.filter(
        (col) =>
          col.field !== "actions" &&
          col.dataType !== "actions" &&
          col.visible !== false &&
          col.exportable !== false
      ),
    [columns]
  )

  // Initialize state on open
  useEffect(() => {
    if (isOpen) {
      const initialColumns = new Set(availableColumns.map((col) => col.field))
      setSelectedColumns(initialColumns)
      selectedColumnsRef.current = initialColumns

      const defaults: Record<string, any> = {}
      filters?.forEach((f) => {
        if (f.type === "dateRange") {
          const { from, to } = defaultRange(f)
          defaults[`${f.field}_from`] = from
          defaults[`${f.field}_to`] = to
        }
      })
      setFilterValues(defaults)
      filterValuesRef.current = defaults

      setFileType("excel")
      setOrientation("landscape")
      setPageSize("a4")
      setShowPreview(false)
    } else {
      if (prevBlobUrlRef.current) {
        URL.revokeObjectURL(prevBlobUrlRef.current)
        prevBlobUrlRef.current = null
      }
      setPreviewUrl(null)
    }
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedColumnFields = useMemo(() => Array.from(selectedColumns), [selectedColumns])

  // Date range is a required field — block exports until both From and To are set.
  const missingDateRange = useMemo(() => {
    if (!filters || filters.length === 0) return false
    return filters.some((f) => {
      if (f.type !== "dateRange") return false
      const from = filterValues[`${f.field}_from`]
      const to = filterValues[`${f.field}_to`]
      return !from || !to
    })
  }, [filters, filterValues])

  // Safety net: if a date-range value ever becomes empty (e.g. Flatpickr's
  // display goes out of sync with React state), auto-restore the last valid
  // date or the default range. This guarantees the user can never end up
  // with empty date inputs while the modal is open.
  useEffect(() => {
    if (!isOpen || !filters || filters.length === 0) return
    const patch: Record<string, any> = {}
    let needsPatch = false
    filters.forEach((f) => {
      if (f.type !== "dateRange") return
      const fromKey = `${f.field}_from`
      const toKey = `${f.field}_to`
      if (!filterValues[fromKey]) {
        patch[fromKey] = defaultRange(f).from
        needsPatch = true
      }
      if (!filterValues[toKey]) {
        patch[toKey] = defaultRange(f).to
        needsPatch = true
      }
    })
    if (needsPatch) {
      const updated = { ...filterValues, ...patch }
      filterValuesRef.current = updated
      setFilterValues(updated)
    }
  }, [isOpen, filters, filterValues])

  // Rows used to render the preview.
  //
  // This used to be eight GENERATED rows — random numbers, 2025 dates, and
  // strings like "Item Name 1" — so the preview showed nothing the user would
  // actually export and couldn't confirm the rows, columns or ordering were
  // right (WEB-319). It now shows real values.
  //
  // Source order: rows explicitly handed to the modal, else the rows the grid
  // already has loaded (real data, already filtered, no fetch needed). We
  // deliberately do NOT call fetchData here — that pulls the entire result set,
  // which is far too expensive just to open the dialog.
  // How many rows this export will actually produce, straight from the grid's
  // filtered total. Surfaced because an unfiltered export on a large table is a
  // slow, heavy request and the user should see that before starting it rather
  // than after.
  const exportRowCount = useMemo(
    () => getGridTotalPeek(gridId)?.() ?? null,
    [gridId, isOpen] // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Opt-in full preview. Off by default because rendering the whole result set
  // means pulling every row AND building a PDF of every page on the main
  // thread — fine for 25 rows, not for thousands, and the preview regenerates
  // on every column/orientation change.
  const [fullPreviewRows, setFullPreviewRows] = useState<any[] | null>(null)
  const [isLoadingFullPreview, setIsLoadingFullPreview] = useState(false)

  const loadFullPreview = useCallback(async () => {
    if (!fetchData && !externalData) return
    try {
      setIsLoadingFullPreview(true)
      const rows = externalData?.length ? externalData : await fetchData!()
      setFullPreviewRows(rows || [])
    } catch (err) {
      console.error("Full preview failed:", describeError(err))
      setFullPreviewRows(null)
    } finally {
      setIsLoadingFullPreview(false)
    }
  }, [fetchData, externalData])

  // Reset when the dialog closes so the next open starts cheap again.
  useEffect(() => {
    if (!isOpen) {
      setFullPreviewRows(null)
      setIsLoadingFullPreview(false)
    }
  }, [isOpen])

  const sampleData = useMemo(() => {
    const PREVIEW_ROW_LIMIT = 25
    const rows = externalData?.length
      ? externalData
      : (getGridRowsPeek(gridId)?.() ?? [])
    return rows.slice(0, PREVIEW_ROW_LIMIT)
  }, [externalData, gridId, isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  /** What the preview actually renders: the full set once requested, else the sample. */
  const previewData = fullPreviewRows ?? sampleData

  // The preview opens below the choices: bring it into sight.
  useEffect(() => {
    if (showPreview) previewRef.current?.scrollIntoView?.({ block: "end" })
  }, [showPreview])

  // Debounced preview generation using static sample data, and only while the
  // preview is shown: drawing the pages is work nobody asked for before that.
  useEffect(() => {
    if (!isOpen || !showPreview || selectedColumnFields.length === 0) {
      setPreviewUrl(null)
      return
    }

    if (previewTimerRef.current) clearTimeout(previewTimerRef.current)

    previewTimerRef.current = setTimeout(() => {
      generatePreview()
    }, 300)

    return () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
    }
  }, [previewData, selectedColumnFields, orientation, pageSize, isOpen, showPreview]) // eslint-disable-line react-hooks/exhaustive-deps

  const generatePreview = useCallback(() => {
    if (previewData.length === 0 || selectedColumnFields.length === 0) return
    try {
      setIsGeneratingPreview(true)
      const blob = generatePDFBlob(previewData, availableColumns, selectedColumnFields, {
        ...pdfOptions,
        orientation,
        pageSize,
      })

      if (prevBlobUrlRef.current) {
        URL.revokeObjectURL(prevBlobUrlRef.current)
      }

      const url = URL.createObjectURL(blob)
      prevBlobUrlRef.current = url
      setPreviewUrl(url + "#navpanes=0&toolbar=0&view=FitH")
    } catch (err) {
      console.error("Preview generation failed:", describeError(err))
    } finally {
      setIsGeneratingPreview(false)
    }
  }, [previewData, availableColumns, selectedColumnFields, orientation, pageSize, pdfOptions])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (prevBlobUrlRef.current) {
        URL.revokeObjectURL(prevBlobUrlRef.current)
      }
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
    }
  }, [])

  // --- Fetch + filter data at export time ---

  const fetchAndFilterData = useCallback(async (): Promise<any[]> => {
    let data: any[] = []

    // Read latest filter values from ref (avoids stale closure issue)
    const currentFilterValues = filterValuesRef.current
    const dateFilter = filters?.find((f) => f.type === "dateRange")
    const dateFrom = dateFilter ? currentFilterValues[`${dateFilter.field}_from`] : undefined
    const dateTo = dateFilter ? currentFilterValues[`${dateFilter.field}_to`] : undefined

    // WEB-316: ask the server for just the columns this export will write.
    // The ticked columns alone are not enough — the client-side filters below
    // read `row[filter.field]`, so a filtered export would compare against
    // undefined if those fields weren't requested too.
    const requestedColumns = Array.from(
      new Set([
        ...Array.from(selectedColumnsRef.current),
        ...(filters?.map((f) => f.field) ?? []),
      ])
    )

    // Fetch data — forward the modal's current date range so the backend
    // can filter server-side instead of us pulling the entire dataset.
    if (externalData) {
      data = externalData
    } else if (fetchData) {
      data = await fetchData(dateFrom, dateTo, requestedColumns)
    }

    // Apply client-side filters (date range, select, text)
    data = data.filter((row) => passesFilters(row, filters, currentFilterValues))

    // The rows stay whole: a column's exportText may read a field that is not ticked (a blood pressure
    // is two of them). The writers take the ticked columns themselves.
    if (onBeforeExport) {
      data = onBeforeExport(data, "export")
    }

    return data
  }, [externalData, fetchData, filters, onBeforeExport])

  // --- Export handlers ---

  const nothingFound = filters && filters.length > 0 ? NOTHING_IN_FILTERS : NOTHING_TO_EXPORT

  // Generate the report PDF and save it as a file — no print dialog, no agent.
  const downloadPdfFile = useCallback(async (notifType: ExportType) => {
    const id = startExport(notifType)
    setIsExporting(true)
    try {
      updateExport(id, "fetching", FETCHING)
      const data = await fetchAndFilterData()

      if (!data.length) {
        failExport(id, nothingFound)
        return
      }

      updateExport(id, "generating", makingText("pdf", data.length), data.length)
      await new Promise((r) => setTimeout(r, 50))

      const blob = generatePDFBlob(data, availableColumns, selectedColumnFields, {
        ...pdfOptions,
        orientation,
        pageSize,
      })

      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `${filename}.pdf`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      completeExport(id, data.length)
    } catch (err) {
      failExport(id, failedText("pdf", err))
    } finally {
      setIsExporting(false)
    }
  }, [fetchAndFilterData, availableColumns, selectedColumnFields, pdfOptions, orientation, pageSize, filename, nothingFound, startExport, updateExport, completeExport, failExport])

  const handleDownloadPDF = useCallback(() => downloadPdfFile("pdf"), [downloadPdfFile])

  // Generate the report PDF and let the user choose WHERE to save it via the native
  // OS "Save As" dialog (File System Access API). No browser print preview. Falls back
  // to a normal download (Downloads folder) on browsers without showSaveFilePicker.
  const savePdfViaPicker = useCallback(async (notifType: ExportType) => {
    // Request the file handle FIRST — while the click still has user activation
    // (calling it after an await would be rejected for lacking a user gesture).
    const picker = (window as unknown as { showSaveFilePicker?: (opts: unknown) => Promise<any> }).showSaveFilePicker
    let handle: any = null
    if (typeof picker === "function") {
      try {
        handle = await picker({
          suggestedName: `${filename}.pdf`,
          types: [{ description: "PDF Document", accept: { "application/pdf": [".pdf"] } }],
        })
      } catch (e: any) {
        if (e?.name === "AbortError") return // user cancelled the Save dialog → stop quietly
        handle = null // unsupported / denied → fall back to download below
      }
    }

    const id = startExport(notifType)
    setIsExporting(true)
    try {
      updateExport(id, "fetching", FETCHING)
      const data = await fetchAndFilterData()

      if (!data.length) {
        failExport(id, nothingFound)
        return
      }

      updateExport(id, "generating", makingText("pdf", data.length), data.length)
      await new Promise((r) => setTimeout(r, 50))

      const blob = generatePDFBlob(data, availableColumns, selectedColumnFields, {
        ...pdfOptions,
        orientation,
        pageSize,
      })

      if (handle) {
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()
      } else {
        // Fallback: download to the Downloads folder (no picker available).
        const url = URL.createObjectURL(blob)
        const link = document.createElement("a")
        link.href = url
        link.download = `${filename}.pdf`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        URL.revokeObjectURL(url)
      }

      completeExport(id, data.length, `PDF saved with ${recordsText(data.length)}.`)
    } catch (err) {
      failExport(id, failedText("pdf", err))
    } finally {
      setIsExporting(false)
    }
  }, [fetchAndFilterData, availableColumns, selectedColumnFields, pdfOptions, orientation, pageSize, filename, nothingFound, startExport, updateExport, completeExport, failExport])

  const handleDownloadCSV = useCallback(async () => {
    const id = startExport("csv")
    setIsExporting(true)
    try {
      updateExport(id, "fetching", FETCHING)
      const data = await fetchAndFilterData()

      if (!data.length) {
        failExport(id, nothingFound)
        return
      }

      updateExport(id, "generating", makingText("csv", data.length), data.length)
      await new Promise((r) => setTimeout(r, 50))

      exportToCSVWithColumns(data, filename, availableColumns, selectedColumnFields)
      completeExport(id, data.length)
    } catch (err) {
      failExport(id, failedText("csv", err))
    } finally {
      setIsExporting(false)
    }
  }, [fetchAndFilterData, filename, availableColumns, selectedColumnFields, nothingFound, startExport, updateExport, completeExport, failExport])

  const handleDownloadExcel = useCallback(async () => {
    const id = startExport("excel")
    setIsExporting(true)
    try {
      updateExport(id, "fetching", FETCHING)
      const data = await fetchAndFilterData()

      if (!data.length) {
        failExport(id, nothingFound)
        return
      }

      updateExport(id, "generating", makingText("excel", data.length), data.length)
      await new Promise((r) => setTimeout(r, 50))

      exportToExcelWithColumns(data, filename, availableColumns, selectedColumnFields)
      completeExport(id, data.length)
    } catch (err) {
      failExport(id, failedText("excel", err))
    } finally {
      setIsExporting(false)
    }
  }, [fetchAndFilterData, filename, availableColumns, selectedColumnFields, nothingFound, startExport, updateExport, completeExport, failExport])

  // --- Direct-to-printer (Print Agent) ---
  // Probe the local Print Agent once when the modal opens so handlePrint can
  // decide SYNCHRONOUSLY at click time whether to print directly (no window.open),
  // which keeps the browser-print fallback inside the user gesture (no popup block).
  const [agentReady, setAgentReady] = useState(false)
  // Lower-cased names of printers the agent currently sees — used to tell whether a
  // mapped real printer is actually attached (decided synchronously at click time).
  const [availablePrinters, setAvailablePrinters] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!isOpen) {
      setAgentReady(false)
      setAvailablePrinters(new Set())
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const health = adapters.print ? await adapters.print.health() : { isPaired: false }
        if (cancelled) return
        const paired = !!health?.isPaired
        setAgentReady(paired)
        if (paired) {
          try {
            const list = (await adapters.print?.listPrinters()) ?? []
            if (!cancelled) setAvailablePrinters(new Set(list.map((p) => p.name.toLowerCase())))
          } catch {
            if (!cancelled) setAvailablePrinters(new Set())
          }
        } else {
          setAvailablePrinters(new Set())
        }
      } catch {
        if (!cancelled) {
          setAgentReady(false)
          setAvailablePrinters(new Set())
        }
      }
    })()
    return () => { cancelled = true }
  }, [isOpen])

  // Resolve what the Print button will do, from the "report" printer mapping:
  //   - empty            → "Use browser print dialog" (the blank option in Printer Settings)
  //   - PDF-type printer → save PDF to a chosen folder
  //   - real printer attached (in the agent's list) → print directly  ("Print → <printer>")
  //   - real printer NOT attached / no agent        → save PDF to a chosen folder
  const mappedPrinter = adapters.print?.getMapping(PRINT_DOC_TYPE) || null
  const printerAttached =
    !!mappedPrinter && !isPdfPrinter(mappedPrinter) && agentReady && availablePrinters.has(mappedPrinter.toLowerCase())
  const printDestination = printerAttached ? mappedPrinter : null
  const printTooltip = !mappedPrinter
    ? "Print with the browser's print dialog"
    : printerAttached
    ? `Print to ${mappedPrinter}`
    : isPdfPrinter(mappedPrinter)
    ? "Saves a PDF in a folder you choose"
    : "The printer is not available, so this saves a PDF in a folder you choose"

  // Browser print dialog — used only when no printer is mapped (the explicit
  // "Use browser print dialog" choice). window.open runs synchronously from the
  // click (the branch is decided without an await) so it isn't popup-blocked.
  const printViaBrowserDialog = useCallback(async () => {
    const printWindow = window.open("", "_blank")
    if (!printWindow) {
      const id = startExport("print")
      failExport(id, PRINT_WINDOW_BLOCKED)
      return
    }
    printWindow.document.write(`
      <!DOCTYPE html>
      <html><head><title>Loading...</title>
        <style>body { font-family: Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; color: #666; }</style>
      </head><body><div><p style="font-size: 18px;">Loading data for print...</p></div></body></html>
    `)

    const notificationId = startExport("print")
    setIsExporting(true)
    try {
      updateExport(notificationId, "fetching", FETCHING)

      const currentFilterValues = filterValuesRef.current
      const dateFilter = filters?.find((f) => f.type === "dateRange")
      const printDateFrom = dateFilter ? currentFilterValues[`${dateFilter.field}_from`] : undefined
      const printDateTo = dateFilter ? currentFilterValues[`${dateFilter.field}_to`] : undefined

      let rawData: any[] = []
      if (externalData) rawData = externalData
      else if (fetchData) rawData = await fetchData(printDateFrom, printDateTo)

      rawData = rawData.filter((row) => passesFilters(row, filters, currentFilterValues))

      if (rawData.length === 0) {
        printWindow.close()
        failExport(notificationId, filters && filters.length > 0 ? NOTHING_IN_FILTERS : NOTHING_TO_PRINT)
        return
      }

      updateExport(notificationId, "generating", makingText("print", rawData.length), rawData.length)

      const currentSelectedFields = Array.from(selectedColumnsRef.current)
      const visibleColumns = availableColumns.filter((col) => currentSelectedFields.includes(col.field))
      const headers = visibleColumns.map((col) => col.headerName)
      const rows = rawData.map((item) =>
        visibleColumns.map((col) => printCellText(col, item[col.field], item))
      )
      const title = pdfOptions?.title || filename.replace(/-/g, " ").replace(/\b\w/g, (l) => l.toUpperCase())

      // G-8: title, headers and every cell are HTML-escaped by the builder.
      printWindow.document.open()
      printWindow.document.write(buildPrintDocument({ title, headers, rows, layout: "window" }))
      printWindow.document.close()
      printWindow.focus()
      setTimeout(() => {
        printWindow.print()
        completeExport(notificationId, rawData.length)
      }, 250)
    } catch (error) {
      console.error("Print error:", describeError(error))
      printWindow.close()
      failExport(notificationId, failedText("print", error))
    } finally {
      setIsExporting(false)
    }
  }, [externalData, fetchData, filters, availableColumns, pdfOptions, filename, startExport, updateExport, completeExport, failExport])

  const handlePrint = useCallback(async () => {
    const mapped = adapters.print?.getMapping(PRINT_DOC_TYPE)

    // 1) No printer mapped → the "Use browser print dialog" choice.
    if (!mapped) {
      await printViaBrowserDialog()
      return
    }

    // 2) "Print to PDF" printer → save the PDF to a folder the user picks.
    if (isPdfPrinter(mapped)) {
      await savePdfViaPicker("print")
      return
    }

    // 3) Real printer that is actually attached (in the agent's list) → print directly.
    if (agentReady && availablePrinters.has(mapped.toLowerCase())) {
      const id = startExport("print")
      setIsExporting(true)
      try {
        updateExport(id, "fetching", FETCHING)
        const data = await fetchAndFilterData()
        if (!data.length) {
          failExport(id, NOTHING_TO_PRINT)
          return
        }
        updateExport(id, "generating", `Sending ${recordsText(data.length)} to the printer…`, data.length)
        const blob = generatePDFBlob(data, availableColumns, selectedColumnFields, {
          ...pdfOptions,
          orientation,
          pageSize,
        })
        const buffer = await blob.arrayBuffer()
        const outcome = (await adapters.print?.print({
          documentType: PRINT_DOC_TYPE,
          contentType: "pdf",
          payload: buffer,
          jobName: filename,
        })) ?? { agentUsed: false, error: "No print agent configured" }
        if (outcome.agentUsed && outcome.result?.success) {
          completeExport(id, data.length)
          return
        }
        failExport(id, printerRefusedText(outcome.error))
      } catch (e) {
        console.error("Direct print error:", describeError(e))
        failExport(id, failedText("print", e))
      } finally {
        setIsExporting(false)
      }
      return
    }

    // 4) Real printer mapped but NOT attached (or no agent) → save the PDF to a folder.
    await savePdfViaPicker("print")
  }, [agentReady, availablePrinters, printViaBrowserDialog, savePdfViaPicker, fetchAndFilterData, availableColumns, selectedColumnFields, orientation, pageSize, pdfOptions, filename, startExport, updateExport, completeExport, failExport])

  // --- Column selection ---

  const toggleColumn = (field: string) => {
    setSelectedColumns((prev) => {
      const next = new Set(prev)
      if (next.has(field)) {
        next.delete(field)
      } else {
        next.add(field)
      }
      selectedColumnsRef.current = next
      return next
    })
  }

  const selectAllColumns = () => {
    const all = new Set(availableColumns.map((col) => col.field))
    setSelectedColumns(all)
    selectedColumnsRef.current = all
  }

  const deselectAllColumns = () => {
    const empty = new Set<string>()
    setSelectedColumns(empty)
    selectedColumnsRef.current = empty
  }

  // --- Filter change handler ---

  const handleFilterChange = (key: string, value: any) => {
    setFilterValues((prev) => {
      const updated = { ...prev, [key]: value }
      filterValuesRef.current = updated
      return updated
    })
  }

  // --- Render ---

  if (!isOpen) return null

  // The value stays ISO; what the user SEES is the host's pattern and week.
  const hostFormat = gridFormat()
  const flatpickrOptions = {
    dateFormat: "Y-m-d",
    ...(hostFormat.datePattern
      ? { altInput: true, altFormat: toFlatpickrPattern(hostFormat.datePattern) }
      : {}),
    ...(hostFormat.weekStartsOn !== undefined ? { locale: { firstDayOfWeek: hostFormat.weekStartsOn } } : {}),
    // Date range is required — disallow manual typing/deletion so the user
    // can only change the value by picking from the calendar. This prevents
    // the "empty input" state entirely.
    allowInput: false,
    disableMobile: true,
  }

  const listName = listNameInSentence(pdfOptions?.title || filename.replace(/[-_]/g, " "))
  const chosenFile = FILE_TYPES.find((type) => type.value === fileType)!
  const exportChosenFile = { excel: handleDownloadExcel, csv: handleDownloadCSV, pdf: handleDownloadPDF }[fileType]
  const cannotExport = isExporting || selectedColumnFields.length === 0 || missingDateRange

  const start = async (job: "export" | "print", work: () => Promise<void>) => {
    setRunning(job)
    try {
      await work()
    } finally {
      setRunning(null)
    }
  }

  const hasFilters = Boolean(renderCustomFilters || (filters && filters.length > 0))
  const hasDates = !renderCustomFilters && Boolean(filters?.some((filter) => filter.type === "dateRange"))
  // The browser's print dialog asks for the paper itself; a printer of the
  // clinic's own takes it from here.
  const paperMatters = fileType === "pdf" || mappedPrinter !== null

  const [shortSide, longSide] = PAGE_SIZES[pageSize].mm
  const [pageWidth, pageHeight] = orientation === "landscape" ? [longSide, shortSide] : [shortSide, longSide]
  const moreThanPreviewed = !fullPreviewRows && exportRowCount !== null && exportRowCount > previewData.length

  const dateInput = (label: string, placeholder: string, key: string) => (
    // The label holds flatpickr's visible input once it is drawn.
    // oxlint-disable-next-line jsx-a11y/label-has-associated-control
    <label className="block min-w-0 max-sm:flex-1">
      <span className="mb-1 block text-xs text-graphite-500">{label}</span>
      <span className="relative block sm:w-44">
        <Flatpickr
          value={filterValues[key] || ""}
          onChange={([d]) => {
            // Date range is required — silently ignore attempts
            // to clear the picker (manual delete, X button, etc.)
            if (!d) return
            handleFilterChange(key, localDay(d))
          }}
          // A copy for each: react-flatpickr writes the handlers into this object,
          // and with one for both a day picked in "From" was set in "To" as well.
          options={{ ...flatpickrOptions }}
          placeholder={placeholder}
          className={`${FIELD} w-full cursor-pointer pe-9`}
        />
        <Glyph
          icon={Calendar}
          className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-graphite-500"
        />
      </span>
    </label>
  )

  return (
    <DialogFrame
      title={`Export ${listName}`}
      onClose={onClose}
      footer={
        <>
          <ActionButton onClick={onClose} className="max-sm:flex-1">
            Cancel
          </ActionButton>
          <ActionButton
            icon={Printer}
            title={printTooltip}
            aria-label={printDestination ? `Print to ${printDestination}` : undefined}
            busy={isExporting && running === "print"}
            disabled={cannotExport}
            onClick={() => start("print", handlePrint)}
            className="max-w-64 min-w-0 max-sm:flex-1"
          >
            Print
            {/* A phone has no room for the printer's name; the button's label has it. */}
            {printDestination && <span className="max-sm:hidden"> to {printDestination}</span>}
          </ActionButton>
          <ActionButton
            variant="primary"
            busy={isExporting && running === "export"}
            disabled={cannotExport}
            onClick={() => start("export", exportChosenFile)}
            className="max-sm:flex-1"
          >
            Export
          </ActionButton>
        </>
      }
    >
      <Group title="File type" besideControl>
        <Choice<FileType>
          label="File type"
          options={FILE_TYPES}
          value={fileType}
          onChange={setFileType}
          describedBy={`${fieldId}-file`}
          focusOnOpen
        />
        <p id={`${fieldId}-file`} className="mt-1.5 text-xs text-graphite-500">
          {chosenFile.hint}
        </p>
      </Group>

      <Group
        title="Columns"
        hint={`${selectedColumns.size} of ${availableColumns.length} chosen`}
        actions={
          <div className="flex gap-4 sm:mt-2">
            <ActionButton variant="quiet" size="text" onClick={selectAllColumns}>
              Select all
            </ActionButton>
            <ActionButton variant="quiet" size="text" onClick={deselectAllColumns}>
              Select none
            </ActionButton>
          </div>
        }
      >
        <div className="-my-1 grid gap-x-6 sm:grid-cols-2 md:grid-cols-3">
          {availableColumns.map((col) => (
            <CheckRow
              key={col.field}
              checked={selectedColumns.has(col.field)}
              onChange={() => toggleColumn(col.field)}
              label={col.headerName}
            />
          ))}
        </div>
        {selectedColumns.size === 0 && (
          <p role="alert" className="mt-2 text-sm text-strike-700">
            Choose at least one column.
          </p>
        )}
      </Group>

      {(hasFilters || exportRowCount !== null) && (
        <Group title={hasDates ? "Rows and dates" : "Rows"}>
          <div className="space-y-4">
            {exportRowCount !== null && (
              <p className="text-sm text-ink">
                {recordsText(exportRowCount)}, as filtered in the list.
                {exportRowCount > 10000 && <span className="text-flag-700"> This may take a while.</span>}
              </p>
            )}

            {renderCustomFilters
              ? renderCustomFilters()
              : filters?.map((filter) => {
                  const id = `${fieldId}-${filter.field}`
                  if (filter.type === "dateRange") {
                    const from = `${filter.field}_from`
                    const to = `${filter.field}_to`
                    return (
                      <fieldset key={filter.field} className="min-w-0">
                        <legend className={FIELD_LABEL}>
                          {filter.label}{" "}
                          <span aria-hidden="true" className="text-strike-600">
                            *
                          </span>
                        </legend>
                        <div className="flex gap-3 sm:gap-4">
                          {dateInput("From", "From date", from)}
                          {dateInput("To", "To date", to)}
                        </div>
                        {(!filterValues[from] || !filterValues[to]) && (
                          <p className="mt-1.5 text-sm text-strike-700">Choose both dates.</p>
                        )}
                      </fieldset>
                    )
                  }

                  if (filter.type === "select") {
                    return (
                      <div key={filter.field}>
                        <label htmlFor={id} className={FIELD_LABEL}>
                          {filter.label}
                        </label>
                        <SelectBox
                          id={id}
                          value={filterValues[filter.field] || ""}
                          onChange={(value) => handleFilterChange(filter.field, value)}
                          options={[{ value: "", label: "All" }, ...(filter.options ?? [])]}
                          className="w-full sm:w-64"
                        />
                      </div>
                    )
                  }

                  if (filter.type === "text") {
                    return (
                      <div key={filter.field}>
                        <label htmlFor={id} className={FIELD_LABEL}>
                          {filter.label}
                        </label>
                        <input
                          id={id}
                          type="text"
                          value={filterValues[filter.field] || ""}
                          onChange={(e) => handleFilterChange(filter.field, e.target.value)}
                          placeholder={filter.placeholder}
                          className={`${FIELD} w-full sm:w-64`}
                        />
                      </div>
                    )
                  }

                  return null
                })}
          </div>
        </Group>
      )}

      {paperMatters && (
        <Group title="Paper" hint={fileType === "pdf" ? undefined : "For printing"}>
          <div className="flex flex-wrap gap-x-5 gap-y-4">
            <div className="max-sm:w-full">
              <label htmlFor={`${fieldId}-paper`} className={FIELD_LABEL}>
                Size
              </label>
              <SelectBox
                id={`${fieldId}-paper`}
                value={pageSize}
                onChange={(value) => setPageSize(value as PageSize)}
                options={Object.entries(PAGE_SIZES).map(([value, size]) => ({ value, label: size.label }))}
                className="w-full sm:w-52"
              />
            </div>
            <div className="max-sm:w-full">
              <p className={FIELD_LABEL}>Orientation</p>
              <Choice<"landscape" | "portrait">
                label="Orientation"
                options={ORIENTATIONS}
                value={orientation}
                onChange={setOrientation}
              />
            </div>
          </div>
        </Group>
      )}

      <Group title="Preview" besideControl>
        <ActionButton aria-expanded={showPreview} onClick={() => setShowPreview((shown) => !shown)}>
          {showPreview ? "Hide preview" : "Show preview"}
        </ActionButton>
      </Group>

      {showPreview && (
        <div ref={previewRef} className="pb-5">
          {/* Say plainly that this is a sample of the first N rows, not the
              export itself. The preview renders REAL rows, so without this it
              looks like a complete-but-truncated export and the user reasonably
              concludes the export is capped. */}
          {previewData.length > 0 && selectedColumnFields.length > 0 && (
            <p className="mb-2 flex flex-wrap items-center gap-x-3 text-sm text-graphite-600">
              {moreThanPreviewed
                ? `The first ${previewData.length} of ${recordsText(exportRowCount)}. The export has them all.`
                : fullPreviewRows || exportRowCount !== null
                  ? "Every record is shown."
                  : `The first ${recordsText(previewData.length)}.`}
              {moreThanPreviewed && (
                <ActionButton
                  variant="quiet"
                  size="text"
                  onClick={loadFullPreview}
                  busy={isLoadingFullPreview}
                  title={
                    exportRowCount > 5000
                      ? "Draws every record, which takes a while for a list this long"
                      : "Draw every record in the preview"
                  }
                >
                  Preview all
                </ActionButton>
              )}
            </p>
          )}
          <div className="flex justify-center rounded-lg bg-graphite-100 p-3 sm:p-4">
            <div
              className="flex items-center justify-center bg-white text-center text-sm text-graphite-600 shadow-md"
              style={{
                // As wide as the dialog allows, and never taller than what fits on the screen.
                width: `min(100%, calc(56vh * ${pageWidth / pageHeight}))`,
                aspectRatio: `${pageWidth} / ${pageHeight}`,
              }}
            >
              {selectedColumnFields.length === 0 ? (
                "Choose a column to see the preview."
              ) : previewUrl && canShowPdfInPage() ? (
                <iframe src={previewUrl} className="h-full w-full border-0" title="PDF Preview" />
              ) : previewUrl ? (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-pen-700 underline-offset-2 hover:underline"
                >
                  Open the preview
                </a>
              ) : previewData.length === 0 ? (
                /* No rows to preview — the grid has nothing loaded, or the current
                   filters match nothing. */
                "The list has no records to show."
              ) : (
                <span className="inline-flex items-center gap-2">
                  <Spinner />
                  Drawing the preview…
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </DialogFrame>
  )
}

export default ExportModal
