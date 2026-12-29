import { useState, useCallback, useMemo } from "react"
import type { Column, PDFExportOptions } from "@medicore/data-grid"
import { getGridExportFetcher } from "@medicore/data-grid"
import type { ExportFilter, ExportModalProps } from "../ExportModal"

interface UseExportModalOptions {
  columns: Column[]
  fetchAllData: (dateFrom?: string, dateTo?: string) => Promise<any[]>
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
  filters?: ExportFilter[]
  /** Shorthand: auto-creates a dateRange filter for this field */
  dateFilterField?: string
  /** Custom label for the auto-created date filter (default: "Date Created") */
  dateFilterLabel?: string
}

interface UseExportModalReturn {
  isOpen: boolean
  open: () => void
  close: () => void
  modalProps: ExportModalProps
}

export const useExportModal = ({
  columns,
  fetchAllData,
  gridId,
  filename,
  pdfOptions,
  filters: customFilters,
  dateFilterField,
  dateFilterLabel = "Date Created",
}: UseExportModalOptions): UseExportModalReturn => {
  const [isOpen, setIsOpen] = useState(false)

  const open = useCallback(() => setIsOpen(true), [])
  const close = useCallback(() => setIsOpen(false), [])

  // Build filters: use custom filters if provided, or auto-create from dateFilterField
  const filters = useMemo<ExportFilter[] | undefined>(() => {
    // When the export is driven by a grid, that grid's filters are the single
    // source of truth and are applied by the SERVER. The modal's own filters
    // are applied client-side, AFTER the full result set has been downloaded
    // (see ExportModal's `data.filter(...)`), so they cost a full fetch, narrow
    // the file without narrowing the work, and can silently contradict what the
    // user filtered in the grid. Don't offer them.
    if (gridId) return undefined
    if (customFilters) return customFilters
    if (dateFilterField) {
      return [
        {
          type: "dateRange" as const,
          field: dateFilterField,
          label: dateFilterLabel,
        },
      ]
    }
    return undefined
  }, [gridId, customFilters, dateFilterField, dateFilterLabel])

  const modalProps = useMemo<ExportModalProps>(
    () => ({
      isOpen,
      onClose: close,
      columns,
      // Prefer the grid's filter-aware fetcher; fall back to the page's.
      fetchData: getGridExportFetcher(gridId) ?? fetchAllData,
      gridId,
      filters,
      filename,
      pdfOptions,
    }),
    [isOpen, close, columns, fetchAllData, gridId, filters, filename, pdfOptions]
  )

  return { isOpen, open, close, modalProps }
}

export default useExportModal
