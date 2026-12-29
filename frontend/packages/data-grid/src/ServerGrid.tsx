import React, { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Check, ChevronDown, CircleAlert, Download, LoaderCircle, RefreshCw, X } from "lucide-react"
import { Grid } from "./components/Grid"
import { GridMenu, GridMenuDivider, GridMenuItem, MENU_ICON } from "./components/GridMenu"
import { GridSkeleton } from "./components/GridSkeleton"
import { useDrawnWidth } from "./components/drawnWidth"
import { hasRowActions, menuColumn } from "./components/rowMenu"
import { buildRequestedColumns } from "./request/leanColumns"
import type { Column, GridFilterBar } from "./types/grid"
import type { CustomContextMenuItem } from "./components/GridBody"
import { useGridAdapters } from "./adapters/GridAdapterProvider"
import type { ToastType } from "./adapters/types"
import { gridFormat } from "./adapters/format"
import type { PDFExportOptions } from "./types/export"
import CardGrid from "./components/CardGrid"
import {
  registerGridExportFetcher,
  unregisterGridExportFetcher,
  registerGridRowsPeek,
  unregisterGridRowsPeek,
  registerGridTotalPeek,
  unregisterGridTotalPeek,
} from "./registry/gridExportRegistry"
import { activeConditions, buildRequestFilters, pruneFilterConfig } from "./request/filters"
import {
  buildExportRequestPayload,
  buildRequestPayload,
  isExportTruncated,
  resolveMaxExportRows,
  type GridSortState,
} from "./request/buildRequest"
import { readSortFromSearch, resolveEffectiveSort } from "./request/sort"
import { isAbortError, LatestRequestGate } from "./request/requestGate"
import { readFiltersFromSearch, replaceSearch, syncFiltersInSearch } from "./url/filterParams"
import { applyColumnAccess, listedFieldSet } from "./access/columnAccess"
import { useColumnAccess } from "./access/useColumnAccess"
import { GRID_SETTINGS_RESET_EVENT, type GridSettingsResetDetail } from "./settings/gridSettingsEvents"
import { gridText, safeErrorSummary } from "./i18n/gridText"

/*
 * G-13: no stylesheet import here. The host imports `@medicore/data-grid/styles.css`
 * exactly once; a side-effect import from the component put the grid's CSS in
 * the page twice (and in the wrong cascade position).
 */

const TOAST_TITLES: Record<ToastType, string> = {
  success: "Success",
  error: "Error",
  warning: "Warning",
  info: "Notice",
}

/**
 * H-4: a FALLBACK only. Every grid notification goes to `adapters.toast`; this
 * renders solely when a host hands the grid adapters without one.
 */
const FallbackToast: React.FC<{
  show: boolean
  message: string
  type: ToastType
  onClose: () => void
}> = ({ show, message, type, onClose }) => {
  if (!show) return null
  const Icon = type === "success" ? Check : type === "error" ? X : CircleAlert
  return (
    <div className={`dg-toast dg-toast--${type}`} role={type === "error" ? "alert" : "status"}>
      <span className="dg-toast-icon">
        <Icon {...MENU_ICON} size={16} />
      </span>
      <div className="dg-toast-body">
        <h4 className="dg-toast-title">{TOAST_TITLES[type]}</h4>
        <p className="dg-toast-message">{message}</p>
      </div>
      <button type="button" className="dg-toast-close" onClick={onClose} aria-label="Dismiss">
        <X {...MENU_ICON} size={16} />
      </button>
    </div>
  )
}


/** Props of the server-driven grid. Exported from the package index (H-5). */
export interface ServerGridProps {
  data?: any[]
  columns: Column[]
  /**
   * WEB-316. Send the list of columns this grid renders with every server
   * request, so the endpoint can return just those instead of every column of
   * the underlying view.
   *
   * Opt-in per grid: the page must declare any field it reads outside a
   * rendered column via `requiredFields` — otherwise those fields arrive
   * undefined.
   */
  leanPayload?: boolean
  /**
   * Fields the page needs on every row even when their column is hidden (or has
   * no column at all): the row id, anything a row action, context menu or
   * double-click handler reads. Only used when `leanPayload` is on. Fields the
   * caller may not see (G-2) are never requested.
   *
   * Must be a stable reference — define it at module scope, not inline, or
   * every render rebuilds the request and re-fetches.
   */
  requiredFields?: string[]
  /**
   * False while the page is still resolving which columns to show (saved grid
   * settings loading). With `leanPayload` on, the grid holds its first request
   * until then: firing one against the default column set would fetch a
   * full-width page and immediately supersede it with the right one. Ignored
   * unless `leanPayload` is set. (The grid itself also waits for the
   * column-access response of its `gridId` — see G-2 / G-10.)
   */
  columnsReady?: boolean
  loading?: boolean
  error?: string | null
  totalRecords?: number
  onRowUpdate?: (updatedRow: any) => void
  /** @deprecated Belonged to the built-in delete panel, which no host could open; ignored. Use `onDelete`. */
  onRowDelete?: (row: any) => void
  onRefresh?: () => void
  pagination?: boolean
  pageSize?: number
  editable?: boolean
  columnChooser?: boolean
  title?: string
  /** Shown when the grid has no rows (H-5: this prop used to be ignored). */
  emptyMessage?: string
  // The host's own filters (a toolbar above the grid) narrow the list: an empty
  // table then says that nothing matches, not that there is nothing.
  hostFiltered?: boolean
  /** Keep it the same object from render to render. */
  filterBar?: GridFilterBar
  /** Replaces the empty state's icon — a lucide element, say (H-5). */
  emptyIcon?: React.ReactNode
  /** @deprecated Declared by the source but never implemented; ignored. */
  showStats?: boolean
  /** @deprecated Declared by the source but never implemented; ignored. */
  actions?: React.ReactNode
  // Action button configurations
  showActions?: boolean
  onView?: (row: any) => void
  onEdit?: (row: any) => void
  onDelete?: (row: any) => void
  onAssignRoles?: (row: any) => void
  /** @deprecated Belonged to the built-in edit dialog, which no host could open; ignored. Use `onEdit`. */
  editableFields?: Array<{
    key: string
    label: string
    type: string
    colSpan?: number
  }>
  /** @deprecated Belonged to the built-in view panel, which no host could open; ignored. Use `onView`. */
  ViewComponent?: React.ComponentType<{ selectedRow: any; onBack: () => void }>
  // Server-side data fetching props
  apiUrl?: string
  serverSide?: boolean
  methodType?: "GET" | "POST"
  getAuthHeaders?: () => { [key: string]: string }
  /**
   * G-10: the initial sort. No default: without it (and without a sort in the
   * URL) the grid shows the grid definition's `defaultSort` from the
   * column-access response, and if there is none it sends no `sortColumn` at
   * all — the server applies its own default.
   */
  defaultSortColumn?: string
  defaultSortDirection?: "asc" | "desc"
  /** In place of the server's `defaultSort` while nobody has sorted, and followed as it changes: the past, newest first. */
  unsorted?: { column: string; direction: "asc" | "desc" }
  /** @deprecated Passed through to the grid but never used by it; ignored. */
  containerWidth?: string
  additionalParams?: Record<string, any> // Direct API parameters (declared grid params)
  /** @deprecated Declared by the source but never sent; ignored. */
  orFilters?: Array<{
    col: string
    type: string
    value: string
    operatorType: "and" | "or"
  }>
  showCheckboxes?: boolean
  selectedRows?: Set<any>
  onRowSelection?: (rowId: string) => void
  setTotalRecords?: (totalRecords: number) => void
  setLoadedCount?: (loadedCount: number) => void
  setCurrentPage?: (page: number) => void
  setTotalPages?: (pages: number) => void
  onPageNavigation?: (callbacks: {
    goToFirstPage: () => void
    goToPreviousPage: () => void
    goToNextPage: () => void
    goToLastPage: () => void
  }) => void
  onSelectAll?: (selectAllFn?: any) => void
  /** @deprecated Declared by the source but never used (`onSelectAll` is what the header uses); ignored. */
  onSelectAllFromHeader?: (selectAllFn?: any) => void
  getRowId?: (row: any) => string
  onSendInviteAction?: (
    row: any,
    showToastCallback: (msg: string, type: "success" | "error" | "info") => void
  ) => void
  // Header search props
  headerSearch?: boolean
  onHeaderSearch?: (field: string, value: string) => void
  // Infinite scroll props
  infiniteScroll?: boolean
  // Column settings persistence callbacks
  onColumnVisibilityChange?: (field: string, visible: boolean) => void
  onColumnWidthChange?: (field: string, width: number) => void
  /** The grid's full column list after a reorder, pin, resize or hide — wire to `useGridSettings().updateColumns` (G-11). */
  onColumnsChange?: (columns: any[]) => void
  /**
   * Grid identifier: keys persisted settings, the URL state
   * (`sort_field_{gridId}`, `filter_{gridId}_{field}`), the export registry and
   * the column-access response (G-2 / G-10 / G-1).
   */
  gridId?: string
  // Column aggregates persistence
  columnAggregates?: Map<string, "sum" | "min" | "max" | "count" | "average" | "none">
  onAggregateChange?: (field: string, type: "sum" | "min" | "max" | "count" | "average" | "none") => void
  // Default grouping columns
  defaultGroupByColumns?: Array<{ field: string; headerName: string }>
  // Whether groups should be expanded by default
  defaultGroupsExpanded?: boolean
  // Opt-in subtotals + grand total. When set, the grid will:
  //   - after each group's rows, inject a "{Group} Total" row with
  //     the listed fields summed (group footer)
  //   - if showGrandTotal is true, append a "Grand Total" row at the
  //     end with the same fields summed across ALL rows
  summaryFields?: string[]
  showGrandTotal?: boolean
  // Custom context menu items
  customContextMenuItems?: CustomContextMenuItem[]
  // Hide default context menu items (View Details, Edit Details, Delete Row)
  hideDefaultContextMenuItems?: boolean
  // Export functionality props
  showExportButtons?: boolean
  exportFileName?: string
  exportTitle?: string
  pdfExportOptions?: PDFExportOptions
  onExportPDF?: (data: any[]) => void
  onExportCSV?: (data: any[]) => void
  onExportAllData?: () => Promise<any[]>
  // Callback when grid data changes (for external export/print functionality)
  onDataChange?: (data: any[]) => void
  // The rows could not be fetched and the grid shows its error. Comes after an
  // onDataChange([]): the list is not empty, it is not known.
  onLoadFailed?: () => void
  // Callback when server response is received (e.g. for report grand totals)
  onResponseLoaded?: (response: Record<string, unknown>) => void
  // Optional: called when a data row is double-clicked (e.g. drill-down in reports)
  onRowDoubleClick?: (row: any) => void
  // Optional: called when a data row is clicked (single click)
  onRowClick?: (row: any) => void
  // Optional: returns a CSS class name for the row based on row data
  getRowClassName?: (row: any) => string
  onExposeUpdateRow?: (updateFn: (rowId: string, updater: (row: any) => any) => void) => void
  cardRenderer?: (row: any, index: number) => React.ReactNode
  displayMode?: "table" | "card"
  footerStats?: Array<{ label: string; value: string }>
  // Natural-height mode for grids embedded inside forms/cards: the grid grows
  // with its rows (up to maxBodyHeight) instead of filling the parent.
  autoHeight?: boolean
  // Max height of the scrolling rows area in autoHeight mode (px, default 420).
  maxBodyHeight?: number
  // false for a grid inside a fixed-height frame (card, tab): don't clamp the
  // rows area to the window (default true; ignored with autoHeight).
  fitToViewport?: boolean
}

/** Columns an export writes: visible data columns the server lets out. */
const exportableColumns = (cols: Column[]) =>
  cols.filter(
    (col) =>
      col.visible !== false &&
      col.field !== "actions" &&
      col.dataType !== "actions" &&
      col.exportable !== false
  )

export default function ServerGrid({
  data = [],
  columns = [],
  loading = false,
  error = null,
  totalRecords = 0,
  onRowUpdate,
  onRefresh,
  pagination = false,
  pageSize = 10,
  editable = false,
  columnChooser = false,
  title = "Data Grid",
  emptyMessage,
  hostFiltered = false,
  filterBar,
  emptyIcon,

  showActions = false,
  onView,
  onEdit,
  onDelete,
  onAssignRoles,

  apiUrl,
  serverSide = false,
  methodType = "GET",
  getAuthHeaders,
  defaultSortColumn,
  defaultSortDirection = "asc",
  unsorted,
  containerWidth = "74%",
  additionalParams = {}, // Added with default empty object
  showCheckboxes = false,
  selectedRows,
  onRowSelection,
  setTotalRecords,
  setLoadedCount,
  setCurrentPage: setCurrentPageProp,
  setTotalPages: setTotalPagesProp,
  onPageNavigation,
  onSelectAll,
  onSendInviteAction,
  getRowId = (row) =>
    row.itemStoreID ||
    row.id ||
    row.itemID ||
    row.userId ||
    row.userID ||
    `fallback_${Math.random()}`,
  headerSearch = false,
  onHeaderSearch,
  infiniteScroll = false,
  onColumnVisibilityChange,
  onColumnWidthChange,
  onColumnsChange,
  gridId,
  columnAggregates,
  onAggregateChange,
  defaultGroupByColumns = [],
  defaultGroupsExpanded = false,
  summaryFields,
  showGrandTotal = false,
  customContextMenuItems = [],
  hideDefaultContextMenuItems = false,
  showExportButtons = false,
  exportFileName = "data-export",
  exportTitle = "Data Export",
  pdfExportOptions,
  onExportPDF,
  onExportCSV,
  onExportAllData,
  onDataChange,
  onLoadFailed,
  onResponseLoaded,
  onRowDoubleClick,
  onRowClick,
  getRowClassName,
  onExposeUpdateRow,
  cardRenderer,
  displayMode = "table",
  footerStats,
  leanPayload = false,
  requiredFields,
  columnsReady = true,
  autoHeight = false,
  maxBodyHeight = 420,
  fitToViewport = true,
}: ServerGridProps) {
  const adapters = useGridAdapters()
  const [localData, setLocalData] = useState(data)
  const [serverLoading, setServerLoading] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  // The server has answered, and nothing has failed since. From then on the
  // table stays on screen while it loads, rows or not: taking it away for an
  // empty result also took away the search box being typed in.
  const [hasLoaded, setHasLoaded] = useState(false)
  const [serverTotalRecords, setServerTotalRecords] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [currentPageSize, setCurrentPageSize] = useState(pageSize)

  // Header search state for server-side filtering
  const [headerSearchConfig, setHeaderSearchConfig] = useState<Record<string, string>>({})

  // Infinite scroll state
  const [infiniteScrollData, setInfiniteScrollData] = useState<any[]>([])
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreData, setHasMoreData] = useState(true)

  // Static checkbox selection state (no API calls)
  const [internalSelectedRows, setInternalSelectedRows] = useState<Set<string>>(
    new Set()
  )

  // ── Column access: G-2 (restricted columns), G-10 (default sort), G-1 (export cap) ──
  //
  // The server lists only the columns this caller may see. The grid waits for
  // that list before its first request, removes every column it does not name
  // (from the table, the chooser, the requested `columns`, the filters and the
  // sort) and merges the server's sortable / filterable / dataType metadata
  // into the rest. One request per grid, shared with useGridSettings through
  // the session store.
  const {
    response: accessResponse,
    status: accessStatus,
    reload: reloadAccess,
  } = useColumnAccess(serverSide ? gridId : undefined)
  const accessPending = accessStatus === "loading"

  // Content-keyed so a revalidated response with the same columns does not
  // look like a change (which would reset paging and re-fetch).
  const listedFieldsKey = useMemo(() => {
    const listed = listedFieldSet(accessResponse)
    return listed ? Array.from(listed).toSorted().join("|") : null
  }, [accessResponse])
  const listedFields = useMemo(
    () => (listedFieldsKey === null ? null : new Set(listedFieldsKey ? listedFieldsKey.split("|") : [])),
    [listedFieldsKey]
  )
  const unsortableFieldsKey = useMemo(
    () =>
      (accessResponse?.columns ?? [])
        .filter((c) => c.sortable === false)
        .map((c) => c.field)
        .toSorted()
        .join("|"),
    [accessResponse]
  )
  const unsortableFields = useMemo(
    () => new Set(unsortableFieldsKey ? unsortableFieldsKey.split("|") : []),
    [unsortableFieldsKey]
  )
  const accessDefaultSortKey = accessResponse?.defaultSort?.column
    ? `${accessResponse.defaultSort.column}|${accessResponse.defaultSort.direction === "desc" ? "desc" : "asc"}`
    : ""
  const effectiveColumns = useMemo(
    () => applyColumnAccess(columns, accessResponse),
    [columns, accessResponse]
  )
  const maxExportRows = resolveMaxExportRows(accessResponse)

  // The table keeps its own copy of the columns. After "Reset to default", or a
  // change made elsewhere, the host fetches its settings again: once its columns
  // are new, the table takes them over.
  const [columnsVersion, setColumnsVersion] = useState(0)
  const hostColumnsRef = useRef(columns)
  const replacedColumnsRef = useRef<typeof columns | null>(null)
  useEffect(() => {
    hostColumnsRef.current = columns
    if (!replacedColumnsRef.current || replacedColumnsRef.current === columns) return
    replacedColumnsRef.current = null
    setColumnsVersion((version) => version + 1)
  }, [columns])
  useEffect(() => {
    if (!gridId) return
    const onReset = (event: Event) => {
      const detail = (event as CustomEvent<GridSettingsResetDetail>).detail
      if (detail?.gridId === gridId) replacedColumnsRef.current = hostColumnsRef.current
    }
    window.addEventListener(GRID_SETTINGS_RESET_EVENT, onReset)
    return () => window.removeEventListener(GRID_SETTINGS_RESET_EVENT, onReset)
  }, [gridId])

  // ── Notifications (H-4) ──
  //
  // Every grid notification goes to the host's toast adapter; the grid's own
  // toast is only a fallback for a host that gave none.
  const [toast, setToast] = useState({
    show: false,
    message: "",
    type: "success" as ToastType,
  })
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notify = useCallback(
    (message: string, type: ToastType = "success") => {
      if (adapters.toast && typeof adapters.toast.show === "function") {
        adapters.toast.show(message, type)
        return
      }
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      setToast({ show: true, message, type })
      toastTimerRef.current = setTimeout(() => {
        setToast((prev) => ({ ...prev, show: false }))
      }, 5000)
    },
    [adapters]
  )
  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    },
    []
  )
  const hideToast = () => {
    setToast((prev) => ({ ...prev, show: false }))
  }
  const text = useCallback(
    (key: string, fallback: string, vars?: Record<string, unknown>) =>
      gridText(adapters.i18n, key, fallback, vars),
    [adapters]
  )

  const handleRowSelectionChange = (rowIndex: string) => {
    const newSelectedRows = new Set(internalSelectedRows)
    if (newSelectedRows.has(rowIndex)) {
      newSelectedRows.delete(rowIndex)
    } else {
      newSelectedRows.add(rowIndex)
    }
    setInternalSelectedRows(newSelectedRows)

    // Call the external handler if provided (for parent component state sync)
    if (onRowSelection) {
      onRowSelection(rowIndex)
    }
  }

  // Handle select all rows across all pages
  const handleSelectAll = () => {
    if (!onRowSelection) return

    // Get all row IDs from current data
    const allRowIds = localData
      .filter((row: any) => !row.__isGroupHeader)
      .map((row: any) => {
        // Use the same logic as in Grid component
        return (
          row.itemStoreID ||
          row.id ||
          row.itemID ||
          row.userId ||
          row.userID ||
          `fallback_${Math.random()}`
        )
      })

    // Select all rows that are not already selected
    allRowIds.forEach((id) => {
      if (!internalSelectedRows.has(id)) {
        handleRowSelectionChange(id)
      }
    })
  }

  React.useEffect(() => {
    if (!selectedRows) return
    const same =
      selectedRows.size === internalSelectedRows.size &&
      Array.from(selectedRows).every((id) => internalSelectedRows.has(id))
    if (!same) {
      setInternalSelectedRows(new Set(selectedRows))
    }
  }, [selectedRows])

  // URL parameter utilities. `replaceSearch` keeps the router's history state.
  const updateUrlParams = (newParams: Record<string, string>) => {
    const params = new URLSearchParams(window.location.search)

    Object.entries(newParams).forEach(([key, value]) => {
      if (value && value.trim() !== "") {
        params.set(key, value)
      } else {
        params.delete(key)
      }
    })

    replaceSearch(params.toString())
  }

  // Every field of this grid, restricted or not: the fields whose URL state
  // (sort, filters) belongs to this grid.
  const validFieldSet = React.useMemo(
    () => new Set(columns.map((c) => c.field)),
    [columns]
  )

  // Sort is persisted in the URL, scoped per grid so one grid's sort can't leak
  // into another that happens to share a column name. Grids without a gridId
  // keep the legacy shared keys.
  const sortFieldParam = gridId ? `sort_field_${gridId}` : "sort_field"
  const sortDirectionParam = gridId ? `sort_direction_${gridId}` : "sort_direction"

  // Initialize sort config from URL parameters, else the host's default.
  const initializeSortFromUrl = (): GridSortState | null => {
    const { sort, stale } = readSortFromSearch(
      window.location.search,
      sortFieldParam,
      sortDirectionParam,
      validFieldSet
    )
    // A persisted sort field that isn't a column here belongs to a different
    // screen: drop it rather than forward a column the API will reject.
    if (stale) updateUrlParams({ [sortFieldParam]: "", [sortDirectionParam]: "" })
    if (sort) return sort
    return defaultSortColumn
      ? { field: defaultSortColumn, direction: defaultSortDirection }
      : null
  }

  // Initialize state with URL parameters
  const [sortConfig, setSortConfig] = useState<GridSortState | null>(initializeSortFromUrl)
  // Once the user sorts (or clears the sort), the server's default no longer applies.
  const [sortTouched, setSortTouched] = useState(false)
  // G-5: this grid's own URL keys (`filter_{gridId}_{field}`), decoded once.
  const [filterConfig, setFilterConfig] = useState<any>(() =>
    readFiltersFromSearch(window.location.search, gridId, validFieldSet)
  )

  // G-10: the sort a request carries. Never a hard-coded default, never a
  // column the server would reject.
  const unsortedKey = unsorted ? `${unsorted.column}|${unsorted.direction}` : accessDefaultSortKey
  const effectiveSort = useMemo(() => {
    const [defaultColumn, defaultDirection] = unsortedKey ? unsortedKey.split("|") : [undefined, undefined]
    return resolveEffectiveSort({
      sort: sortConfig,
      userTouched: sortTouched,
      accessDefault: defaultColumn ? { column: defaultColumn, direction: defaultDirection } : null,
      listedFields,
      unsortableFields,
    })
  }, [sortConfig, sortTouched, unsortedKey, listedFields, unsortableFields])

  // G-2: a filter on a column the caller may not see (restored from a URL, say)
  // is neither shown nor sent. G-12: value-less conditions are kept.
  const effectiveFilterConfig = useMemo(
    () => pruneFilterConfig(filterConfig, listedFields),
    [filterConfig, listedFields]
  )

  // The `filters` payload — the one implementation shared by the page fetch,
  // the refresh and the export (see request/filters.ts).
  const buildFilters = useCallback(
    () => buildRequestFilters(effectiveFilterConfig, headerSearchConfig, effectiveColumns, listedFields),
    [effectiveFilterConfig, headerSearchConfig, effectiveColumns, listedFields]
  )

  // WEB-316: the columns this grid actually renders. Undefined disables the
  // feature and the request goes out exactly as it did before. G-2: required
  // fields the caller may not see are never requested (the server would reject
  // the request; the id and always-included columns come back regardless).
  // A field the rows are grouped by is needed as well: grouping hides its column,
  // and without its values every row fell into one group called "Unknown".
  const [groupedFields, setGroupedFields] = useState<string[]>(() =>
    (defaultGroupByColumns ?? []).map((col) => col.field)
  )
  const handleGroupedChange = useCallback((field: string, grouped: boolean) => {
    setGroupedFields((prev) =>
      grouped ? [...prev.filter((f) => f !== field), field] : prev.filter((f) => f !== field)
    )
  }, [])
  const neededFields = [
    ...(requiredFields ?? []),
    ...groupedFields.filter((f) => effectiveColumns.some((col) => col.field === f)),
  ]
  const requiredFieldsKey = neededFields.join(",")
  const requestedColumns = useMemo(
    () =>
      leanPayload && serverSide
        ? buildRequestedColumns(
            effectiveColumns,
            listedFields ? neededFields.filter((f) => listedFields.has(f)) : neededFields
          )
        : undefined,
    // The needed fields are keyed by their joined value so a page passing a fresh
    // array each render can't rebuild the request and re-fetch in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leanPayload, serverSide, effectiveColumns, requiredFieldsKey, listedFields]
  )

  // Builds the request payload for any grid fetch — page, refresh, or export.
  const buildPayload = useCallback(
    (startRow: number, endRow: number, extra?: Record<string, any>) =>
      buildRequestPayload({
        startRow,
        endRow,
        sort: effectiveSort,
        filters: buildFilters(),
        requestedColumns,
        extra,
        additionalParams,
      }),
    [effectiveSort, buildFilters, requestedColumns, additionalParams]
  )

  const authHeaders = useCallback(
    () =>
      getAuthHeaders
        ? getAuthHeaders()
        : {
            "Content-Type": "application/json",
            ...adapters.auth.getHeaders(),
          },
    [getAuthHeaders, adapters]
  )

  // G-1: every row the grid's live filters match, up to the server's export
  // cap. The request says `export=true` (the raised cap, and the export
  // permission) and asks for exactly `maxExportRows` rows — the old
  // `endRow=1000000` was rejected by the server, so every export-all failed.
  // When the filters match more rows than the cap, the user is told.
  const fetchExportRows = useCallback(
    async (extra?: Record<string, any>, exportColumns?: string[]): Promise<any[]> => {
      const narrowed =
        leanPayload && exportColumns?.length
          ? // With what the page reads beside its columns: a column's words may be made of two fields.
            [...new Set([...exportColumns, ...(requiredFields ?? [])])].filter(
              (f) => !listedFields || listedFields.has(f)
            )
          : undefined
      const requestPayload = buildExportRequestPayload(
        {
          sort: effectiveSort,
          filters: buildFilters(),
          requestedColumns,
          extra: {
            ...extra,
            // WEB-316: the export knows the narrowest column set — the ones the
            // user ticked in the dialog. Only meaningful with leanPayload.
            ...(narrowed?.length ? { columns: narrowed.join(",") } : {}),
          },
          additionalParams,
        },
        maxExportRows
      )

      const response = await adapters.http.request({
        method: methodType,
        url: apiUrl,
        ...(methodType === "GET" ? { params: requestPayload } : { data: requestPayload }),
        headers: authHeaders(),
      })

      if (response.data?.isSuccess) {
        const res = response.data.response ?? response.data.Response
        const rows = res?.data ?? res?.Data ?? []
        const matched =
          res?.recordsFiltered ?? res?.RecordsFiltered ?? res?.totalRecords ?? res?.TotalRecords
        if (isExportTruncated(matched, maxExportRows)) {
          notify(
            text("grid.export.truncated", "Only the first {{count}} rows were exported.", {
              count: gridFormat().number(maxExportRows),
            }),
            "warning"
          )
        }
        return rows
      }
      throw new Error(response.data?.message || "Failed to fetch all data")
    },
    [
      leanPayload,
      listedFields,
      effectiveSort,
      buildFilters,
      requestedColumns,
      additionalParams,
      maxExportRows,
      adapters,
      methodType,
      apiUrl,
      authHeaders,
      notify,
      text,
    ]
  )

  // Fetches EVERY row matching the grid's current filters/sort — the data an
  // export should contain. Published to the grid export registry below so the
  // page's Export button can use it instead of its own hand-written fetcher,
  // which is where the filters were being lost (WEB-319).
  const fetchAllFilteredRows = useCallback(
    async (dateFrom?: string, dateTo?: string, exportColumns?: string[]): Promise<any[]> => {
      if (!serverSide || !apiUrl) {
        // Client-side grid: every row is already in memory.
        return infiniteScroll ? infiniteScrollData : localData
      }
      return fetchExportRows(
        {
          ...(dateFrom && { dateFrom }),
          ...(dateTo && { dateTo }),
        },
        exportColumns
      )
    },
    [serverSide, apiUrl, infiniteScroll, infiniteScrollData, localData, fetchExportRows]
  )

  // Publish the fetcher for this grid. Re-runs whenever the fetcher identity
  // changes (i.e. whenever filters/sort change), so an export always reflects
  // what the user is currently looking at.
  useEffect(() => {
    if (!gridId) return
    registerGridExportFetcher(gridId, fetchAllFilteredRows)
    return () => unregisterGridExportFetcher(gridId, fetchAllFilteredRows)
  }, [gridId, fetchAllFilteredRows])

  // Publish the loaded rows so the export modal can preview REAL values without
  // fetching anything.
  const peekLoadedRows = useCallback(
    () => (infiniteScroll ? infiniteScrollData : localData),
    [infiniteScroll, infiniteScrollData, localData]
  )

  useEffect(() => {
    if (!gridId) return
    registerGridRowsPeek(gridId, peekLoadedRows)
    return () => unregisterGridRowsPeek(gridId, peekLoadedRows)
  }, [gridId, peekLoadedRows])

  // Export state
  const [isExporting, setIsExporting] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)
  const [exportMenuAt, setExportMenuAt] = useState({ x: 0, y: 0 })

  // Close export menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (showExportMenu && !target.closest(".export-toolbar")) {
        setShowExportMenu(false)
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [showExportMenu])

  // Export handler for current page data
  const handleExportCurrentPage = useCallback(
    (format: "pdf" | "csv") => {
      const dataToExport = infiniteScroll ? infiniteScrollData : localData
      if (!dataToExport.length) {
        notify(text("grid.export.noData", "No data to export"), "warning")
        return
      }

      const visibleColumns = exportableColumns(effectiveColumns)

      if (format === "pdf") {
        if (onExportPDF) {
          onExportPDF(dataToExport)
        } else {
          adapters.exporters?.toPDF(dataToExport, exportFileName, visibleColumns, {
            title: exportTitle,
            ...pdfExportOptions,
          })
        }
        notify(text("grid.export.pdfDone", "PDF exported successfully"), "success")
      } else {
        if (onExportCSV) {
          onExportCSV(dataToExport)
        } else {
          adapters.exporters?.toCSV(dataToExport, exportFileName, visibleColumns)
        }
        notify(text("grid.export.csvDone", "CSV exported successfully"), "success")
      }
      setShowExportMenu(false)
    },
    [
      infiniteScroll,
      infiniteScrollData,
      localData,
      effectiveColumns,
      exportFileName,
      exportTitle,
      pdfExportOptions,
      onExportPDF,
      onExportCSV,
      adapters,
      notify,
      text,
    ]
  )

  // Export handler for all data (fetches all records from server, G-1)
  const handleExportAllData = useCallback(
    async (format: "pdf" | "csv") => {
      setIsExporting(true)
      setShowExportMenu(false)

      try {
        let allData: any[] = []

        if (onExportAllData) {
          // Use custom export all data function if provided
          allData = await onExportAllData()
        } else if (serverSide && apiUrl) {
          allData = await fetchExportRows()
        } else {
          // Client-side: use all available data
          allData = infiniteScroll ? infiniteScrollData : localData
        }

        if (!allData.length) {
          notify(text("grid.export.noData", "No data to export"), "warning")
          return
        }

        const visibleColumns = exportableColumns(effectiveColumns)
        const count = gridFormat().number(allData.length)

        if (format === "pdf") {
          adapters.exporters?.toPDF(allData, `${exportFileName}-all`, visibleColumns, {
            title: exportTitle,
            subtitle: `Total Records: ${allData.length}`,
            ...pdfExportOptions,
          })
          notify(text("grid.export.pdfDoneCount", "PDF exported with {{count}} records", { count }), "success")
        } else {
          adapters.exporters?.toCSV(allData, `${exportFileName}-all`, visibleColumns)
          notify(text("grid.export.csvDoneCount", "CSV exported with {{count}} records", { count }), "success")
        }
      } catch (error: any) {
        console.error("[ServerGrid] export failed:", safeErrorSummary(error))
        notify(error?.message || text("grid.export.failed", "Failed to export data"), "error")
      } finally {
        setIsExporting(false)
      }
    },
    [
      serverSide,
      apiUrl,
      adapters,
      effectiveColumns,
      infiniteScroll,
      infiniteScrollData,
      localData,
      exportFileName,
      exportTitle,
      pdfExportOptions,
      onExportAllData,
      fetchExportRows,
      notify,
      text,
    ]
  )

  // G-3 / G-4: decides whether a request goes out and whether its response may
  // touch state. The newest request always wins; a failure forgets its key so
  // "Try again" really tries again.
  const gateRef = useRef<LatestRequestGate | null>(null)
  if (!gateRef.current) gateRef.current = new LatestRequestGate()
  const gate = gateRef.current
  useEffect(() => () => gateRef.current?.abort(), [])

  // Set whenever the filter/sort/search set changes. The FIRST response after
  // that must REPLACE the rows rather than append, whatever page it happens to
  // be for — see the merge below.
  const replaceRowsOnNextResponseRef = useRef(false)

  // Another request is due within the half second of the debounce below. The very
  // first one is always followed by such a request, which is answered from the
  // gate when the first succeeded and is a second try when it did not.
  const followUpDueRef = useRef(false)

  // Server-side data fetching function
  const fetchServerData = useCallback(async () => {
    if (!serverSide || !apiUrl) {
      return
    }

    // WEB-316: hold the first request until the page knows which columns it
    // shows. Fetching now would ask for the default set and be replaced moments
    // later by the user's own — two requests, the first a full-width page.
    if (leanPayload && !columnsReady) {
      return
    }

    // G-2 / G-10: hold it until the column-access response is in, too — it
    // says which columns may be requested and what the default sort is.
    if (accessPending) {
      return
    }

    // A unique key for this request: identical requests are deduplicated, and a
    // different one supersedes whatever is in flight (G-4).
    const requestKey = JSON.stringify({
      page: currentPage,
      pageSize: currentPageSize,
      sort: effectiveSort,
      filter: effectiveFilterConfig,
      headerSearch: headerSearchConfig,
      additionalParams,
      // WEB-316: showing a column that wasn't requested needs a refetch — its
      // data was never in the response. Undefined for grids without leanPayload.
      columns: requestedColumns,
    })

    const ticket = gate.begin(requestKey, replaceRowsOnNextResponseRef.current)
    if (!ticket) {
      return
    }

    // Consume the replace-rows flag HERE — the request is now definitely going
    // out. (Reading it in the response handler let it leak onto an unrelated
    // later response, emptying a grid that had perfectly good rows.) A
    // superseded request's flag carries over through the ticket.
    replaceRowsOnNextResponseRef.current = false
    const replaceRowsForThisRequest = ticket.replaceRows

    // Says so in place of the rows and in a message, unless the next try is
    // already on its way: until that one has answered the list is still loading.
    // (A failed load used to flash up and vanish again.)
    const showFailure = (message: string) => {
      if (followUpDueRef.current) return
      setServerError(message)
      setHasLoaded(false)
      setLocalData([])
      setServerTotalRecords(0)
      notify(message, "error")
    }

    let settledAsCurrent = false
    try {
      setServerLoading(true)
      setServerError(null)

      // A new filter/sort set always starts at the first page, whatever page
      // `currentPage` still holds (its reset is asynchronous).
      const pageForThisRequest = replaceRowsForThisRequest ? 1 : currentPage
      const startRow = (pageForThisRequest - 1) * currentPageSize
      const endRow = startRow + currentPageSize

      const requestPayload = buildPayload(startRow, endRow)

      const response = await adapters.http.request({
        method: methodType,
        url: apiUrl,
        ...(methodType === "GET"
          ? { params: requestPayload }
          : { data: requestPayload }),
        headers: authHeaders(),
        signal: ticket.signal,
      })

      // G-4: a superseded request's answer describes an old question.
      if (!gate.isCurrent(ticket)) return

      // Handle the response structure (camelCase; PascalCase tolerated)
      if (response.data?.isSuccess) {
        const responseData = response.data.response ?? response.data.Response
        const fetchedData = responseData?.data ?? responseData?.Data ?? []
        // Prefer recordsFiltered (post-filter count) over totalRecords: with a
        // quick filter matching 3 of 8,856 rows, infinite scroll would never
        // stop if it compared against the unfiltered total.
        const totalRecs =
          responseData?.recordsFiltered ??
          responseData?.RecordsFiltered ??
          responseData?.totalRecords ??
          responseData?.TotalRecords ??
          0

        if (onResponseLoaded) {
          onResponseLoaded(responseData as Record<string, unknown>)
        }

        if (infiniteScroll) {
          // Append on page > 1, replace on page 1 — EXCEPT the first response
          // after a filter/sort change, which always replaces (WEB-318: an
          // empty filtered page 2 appended to stale rows looked like a working
          // filter).
          const replaceRows = replaceRowsForThisRequest || pageForThisRequest === 1
          if (replaceRows) {
            setInfiniteScrollData(fetchedData)
          } else {
            setInfiniteScrollData((prev) => [...prev, ...fetchedData])
          }
          // Check if there's more data to load
          const loadedCount = pageForThisRequest === 1
            ? fetchedData.length
            : (pageForThisRequest - 1) * currentPageSize + fetchedData.length
          setHasMoreData(loadedCount < totalRecs)
        } else {
          setLocalData(fetchedData)
        }
        // An empty answer is an answer: the table itself says so.
        setServerTotalRecords(totalRecs)
        setHasLoaded(true)
        settledAsCurrent = gate.settle(ticket, true)
      } else {
        // G-3: a failed request forgets its key, so an identical retry goes out.
        settledAsCurrent = gate.settle(ticket, false)

        // Handle API error response with detailed error information
        const errorMessage = response.data?.message || text("grid.load.failed", "Failed to fetch data")
        const errors = response.data?.errors || []

        // Combine main message with detailed errors if available
        const fullErrorMessage =
          Array.isArray(errors) && errors.length > 0
            ? `${errorMessage}. Details: ${errors.join("; ")}`
            : errorMessage

        showFailure(fullErrorMessage)
      }
    } catch (error: any) {
      // A superseded request is aborted on purpose; its rejection is not a failure.
      settledAsCurrent = gate.settle(ticket, false)
      if (!settledAsCurrent) return

      // H-1: never the raw error — an axios error carries the request config,
      // bearer token included.
      console.error("[ServerGrid] fetch failed:", safeErrorSummary(error))

      let errorMessage = text("grid.load.failedServer", "Failed to fetch data from server")

      if (isAbortError(error)) {
        errorMessage = text("grid.load.cancelled", "The request was cancelled.")
      } else if (error?.code === "ERR_NETWORK") {
        errorMessage = text(
          "grid.load.network",
          "Network error: Unable to connect to the API server. This could be due to CORS policy, network restrictions, or the server being unavailable."
        )
      } else if (error?.response) {
        errorMessage = `Server error (${error.response.status}): ${
          error.response.data?.message || error.message
        }`
      } else if (error?.request) {
        errorMessage = text(
          "grid.load.noResponse",
          "No response received from server. Please check your network connection."
        )
      } else {
        errorMessage = error?.message || text("grid.load.unknown", "Unknown error occurred")
      }

      showFailure(errorMessage)
    } finally {
      if (settledAsCurrent) {
        setServerLoading(false)
        setLoadingMore(false)
      }
    }
  }, [
    apiUrl,
    serverSide,
    methodType,
    currentPage,
    currentPageSize,
    effectiveSort,
    effectiveFilterConfig,
    headerSearchConfig,
    additionalParams,
    adapters,
    infiniteScroll,
    onResponseLoaded,
    // WEB-316. `requestedColumns` is a string, so it only differs when the set
    // genuinely changes.
    requestedColumns,
    leanPayload,
    columnsReady,
    accessPending,
    buildPayload,
    authHeaders,
    notify,
    text,
    gate,
  ])

  // Handle load more for infinite scroll
  const handleLoadMore = useCallback(() => {
    if (loadingMore || serverLoading || !hasMoreData) return
    if (infiniteScroll && infiniteScrollData.length === 0) return
    setLoadingMore(true)
    setCurrentPage((prev) => prev + 1)
  }, [loadingMore, serverLoading, hasMoreData, infiniteScroll, infiniteScrollData.length])

  // Go back to page 1 when filters/sort/search change.
  //
  // Deliberately does NOT clear the rows: the page-1 response REPLACES the
  // array anyway, so the old rows stay on screen until the new ones arrive
  // (clearing them unmounted the table on every keystroke in a column filter).
  useEffect(() => {
    if (infiniteScroll && serverSide) {
      setCurrentPage(1)
      setHasMoreData(true)
      gate.forget()
      // The next response describes a different result set, so it must replace
      // the rows even if the request in flight is for a later page.
      replaceRowsOnNextResponseRef.current = true
    }
  }, [effectiveFilterConfig, headerSearchConfig, effectiveSort, additionalParams, infiniteScroll, serverSide, gate])

  const additionalParamsStr = JSON.stringify(additionalParams)
  const prevAdditionalParamsRef = React.useRef(additionalParamsStr)
  useEffect(() => {
    if (serverSide && !infiniteScroll && prevAdditionalParamsRef.current !== additionalParamsStr) {
      prevAdditionalParamsRef.current = additionalParamsStr
      setCurrentPage(1)
      gate.forget()
    }
  }, [additionalParamsStr, serverSide, infiniteScroll, gate])

  // Pass handleSelectAll function to parent component
  React.useEffect(() => {
    if (onSelectAll && handleSelectAll) {
      onSelectAll(handleSelectAll)
    }
  }, [onSelectAll, handleSelectAll])

  // Pass total records to parent when it changes
  React.useEffect(() => {
    if (setTotalRecords && serverSide) {
      setTotalRecords(serverTotalRecords)
    }
  }, [serverTotalRecords, setTotalRecords, serverSide])

  // Pass loaded count to parent when data changes
  React.useEffect(() => {
    if (setLoadedCount) {
      const loadedCount = infiniteScroll ? infiniteScrollData.length : localData.length
      setLoadedCount(loadedCount)
    }
  }, [infiniteScrollData.length, localData.length, setLoadedCount, infiniteScroll])

  // Pass current page to parent when it changes
  React.useEffect(() => {
    if (setCurrentPageProp) {
      setCurrentPageProp(currentPage)
    }
  }, [currentPage, setCurrentPageProp])

  // Pass total pages to parent when total records or page size changes
  React.useEffect(() => {
    if (setTotalPagesProp && serverSide) {
      const totalPages = Math.ceil(serverTotalRecords / currentPageSize) || 1
      setTotalPagesProp(totalPages)
    }
  }, [serverTotalRecords, currentPageSize, setTotalPagesProp, serverSide])

  // Page navigation functions
  const goToFirstPage = useCallback(() => {
    if (currentPage > 1) {
      setCurrentPage(1)
    }
  }, [currentPage])

  const goToPreviousPage = useCallback(() => {
    if (currentPage > 1) {
      setCurrentPage(currentPage - 1)
    }
  }, [currentPage])

  const goToNextPage = useCallback(() => {
    const totalPages = Math.ceil(serverTotalRecords / currentPageSize) || 1
    if (currentPage < totalPages) {
      setCurrentPage(currentPage + 1)
    }
  }, [currentPage, serverTotalRecords, currentPageSize])

  const goToLastPage = useCallback(() => {
    const totalPages = Math.ceil(serverTotalRecords / currentPageSize) || 1
    if (currentPage < totalPages) {
      setCurrentPage(totalPages)
    }
  }, [currentPage, serverTotalRecords, currentPageSize])

  // Pass navigation callbacks to parent
  React.useEffect(() => {
    if (onPageNavigation) {
      onPageNavigation({
        goToFirstPage,
        goToPreviousPage,
        goToNextPage,
        goToLastPage,
      })
    }
  }, [onPageNavigation, goToFirstPage, goToPreviousPage, goToNextPage, goToLastPage])

  // G-5: the URL follows this grid's filters — written here, outside any state
  // updater, and touching only this grid's own keys.
  const filterConfigStr = JSON.stringify(filterConfig)
  useEffect(() => {
    if (!serverSide) return
    const next = syncFiltersInSearch(window.location.search, gridId, filterConfig, validFieldSet)
    if (next !== null) replaceSearch(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterConfigStr, gridId, serverSide, validFieldSet])

  // Track if initial load has happened
  const [hasInitiallyLoaded, setHasInitiallyLoaded] = useState(false)

  // Debounced fetch data when dependencies change (but not on initial load)
  // Use stringified values to prevent unnecessary re-renders from object reference changes
  const sortConfigStr = JSON.stringify(effectiveSort)
  const effectiveFilterConfigStr = JSON.stringify(effectiveFilterConfig)
  const headerSearchConfigStr = JSON.stringify(headerSearchConfig)

  useEffect(() => {
    if (serverSide && hasInitiallyLoaded) {
      followUpDueRef.current = true
      const timer = setTimeout(() => {
        followUpDueRef.current = false
        fetchServerData()
      }, 500) // 500ms debounce for API calls

      return () => clearTimeout(timer)
    }
  }, [
    apiUrl,
    serverSide,
    methodType,
    currentPage,
    currentPageSize,
    sortConfigStr,
    effectiveFilterConfigStr,
    headerSearchConfigStr,
    additionalParamsStr,
    adapters,
    hasInitiallyLoaded,
    fetchServerData,
  ])

  // The first fetch: as soon as the grid knows its columns (WEB-316) and the
  // caller's column access (G-2 / G-10). Later fetches are debounced above.
  const readyForFirstFetch = !accessPending && (!leanPayload || columnsReady)
  useEffect(() => {
    if (serverSide && !hasInitiallyLoaded && readyForFirstFetch) {
      followUpDueRef.current = true
      fetchServerData()
      setHasInitiallyLoaded(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverSide, hasInitiallyLoaded, readyForFirstFetch])

  // Update local data when props change (for client-side mode)
  React.useEffect(() => {
    if (!serverSide) {
      setLocalData(data)
    }
  }, [data, serverSide])

  // Notify parent when data changes (for external export/print). Not before the
  // first answer: until then the list is not empty, it is not known.
  const isUnanswered = serverSide && !!apiUrl && !hasLoaded && !serverError
  React.useEffect(() => {
    if (onDataChange && !isUnanswered) {
      const currentData = infiniteScroll ? infiniteScrollData : localData
      onDataChange(currentData)
    }
  }, [localData, infiniteScrollData, infiniteScroll, onDataChange, isUnanswered])

  const loadFailed = serverSide && serverError !== null
  React.useEffect(() => {
    if (loadFailed) onLoadFailed?.()
  }, [loadFailed, onLoadFailed])

  // Expose updateRow function to parent for local row updates (avoids full grid remount)
  React.useEffect(() => {
    if (onExposeUpdateRow) {
      const updateRow = (rowId: string, updater: (row: any) => any) => {
        const mapFn = (row: any) => {
          const id = getRowId(row)
          return id === rowId ? updater(row) : row
        }
        if (infiniteScroll) {
          setInfiniteScrollData((prev) => prev.map(mapFn))
        } else {
          setLocalData((prev) => prev.map(mapFn))
        }
      }
      onExposeUpdateRow(updateRow)
    }
  }, [onExposeUpdateRow, infiniteScroll, getRowId])

  // Handle page change for server-side pagination
  const handlePageChange = (page: number) => {
    setCurrentPage(page)
  }

  // Handle page size change for server-side pagination
  const handlePageSizeChange = (newPageSize: number) => {
    setCurrentPageSize(newPageSize)
    setCurrentPage(1) // Reset to first page
  }

  // Handle sorting for server-side. `direction: null` clears the sort: the
  // request then carries no sortColumn and the server orders by its default.
  const handleSort = (field: string, direction: "asc" | "desc" | null) => {
    if (serverSide) {
      setSortTouched(true)
      setSortConfig(direction ? { field, direction } : null)

      // Update URL parameters for sort (scoped per grid — see sortFieldParam).
      updateUrlParams({
        [sortFieldParam]: direction ? field : "",
        [sortDirectionParam]: direction || "",
      })

      setCurrentPage(1) // Reset to first page
    }
  }

  // Handle filtering for server-side
  const handleFilter = (field: string, conditions: any[], logic: any) => {
    if (serverSide) {
      // G-12: blank / notBlank carry no value and are kept.
      const validConditions = activeConditions(conditions)
      // A pure updater: the URL write happens in the effect above (G-5).
      setFilterConfig((prev: any) => {
        const newConfig = { ...prev }
        if (validConditions.length > 0) {
          newConfig[field] = { conditions: validConditions, logic }
        } else {
          delete newConfig[field]
        }
        return newConfig
      })
      setCurrentPage(1) // Reset to first page
    }
  }

  // Handle clearing all filters. Only THIS grid's URL keys go (G-5).
  const handleClearAllFilters = () => {
    if (serverSide) {
      // Invalidate the duplicate-request cache so the next fetch is not skipped
      gate.forget()
      setFilterConfig({})
      setHeaderSearchConfig({}) // Also clear header search
      setCurrentPage(1)
    }
  }

  // Handle header search for server-side filtering
  const handleHeaderSearch = useCallback(
    (field: string, value: string) => {
      if (serverSide) {
        setHeaderSearchConfig((prev) => {
          const newConfig = { ...prev }
          if (value.trim()) {
            newConfig[field] = value
          } else {
            delete newConfig[field]
          }
          return newConfig
        })
        setCurrentPage(1) // Reset to first page when searching
      }

      // Also call external handler if provided
      if (onHeaderSearch) {
        onHeaderSearch(field, value)
      }
    },
    [serverSide, onHeaderSearch]
  )

  // G-3: "Try again" in the error state. Forgets the failed request's key and
  // re-fetches — and re-reads the column access first if that was what failed.
  const handleRetry = () => {
    if (serverSide) {
      gate.forget()
      if (accessStatus === "failed") reloadAccess()
      fetchServerData()
    } else if (onRefresh) {
      onRefresh()
    }
  }

  const handleRowUpdate = (updatedRow: any) => {
    // Update local state immediately for better UX
    setLocalData((prevData) =>
      prevData.map((row) => {
        // Use a unique identifier to match rows (adjust based on your data structure)
        const idField =
          columns.find((col) => col.field.toLowerCase().includes("id"))
            ?.field || "id"
        return row[idField] === updatedRow[idField] ? updatedRow : row
      })
    )

    // Call the parent's update handler
    if (onRowUpdate) {
      onRowUpdate(updatedRow)
    }
  }

  // Add actions column to columns if showActions is true
  const columnsWithActions = React.useMemo(() => {
    if (showActions) {
      const actionsColumn: Column = {
        field: "actions",
        headerName: "Actions",
        width: 180,
        editable: false,
        sortable: false,
        filterable: false,
        dataType: "actions",
        visible: true,
      }

      return [...effectiveColumns, actionsColumn]
    }

    return effectiveColumns // If showActions is false, return columns without the actions column
  }, [effectiveColumns, showActions])

  const widthOf = useDrawnWidth({
    hasRowMenu: hasRowActions({
      hideDefaultContextMenuItems,
      onViewAction: onView,
      onEditAction: onEdit,
      onDeleteAction: onDelete,
      onSendInviteAction,
      customContextMenuItems,
    }),
    headerSearch,
  })

  // Use server-side states when in server-side mode.
  const currentError = serverSide ? serverError : error
  const currentTotalRecords = serverSide ? serverTotalRecords : totalRecords

  // Publish how many rows the current filters match, so the export dialog can
  // tell the user the size of the export before they start it.
  const totalKnown = !isUnanswered && !loadFailed
  const peekTotal = useCallback(
    () => (totalKnown ? currentTotalRecords : null),
    [totalKnown, currentTotalRecords],
  )
  useEffect(() => {
    if (!gridId) return
    registerGridTotalPeek(gridId, peekTotal)
    return () => unregisterGridTotalPeek(gridId, peekTotal)
  }, [gridId, peekTotal])
  // Use infinite scroll data when enabled, otherwise use localData
  const currentData = infiniteScroll ? infiniteScrollData : localData

  // Get visible columns for skeleton loading
  const visibleColumns = columnsWithActions.filter((col) => col.visible !== false)
  // Enough rows to fill the frame (what does not fit is cut), but a grid that
  // grows with its rows gets a few.
  const skeletonRowCount = Math.min(pageSize, autoHeight ? 5 : 18)

  // Columns can be briefly empty on first load while the column-access rules /
  // saved grid settings resolve. Without a fallback the skeleton renders as just
  // the checkbox column + a single header bar, then "jumps" to the full skeleton
  // once columns arrive — looking like two different loaders. Render the skeleton
  // over placeholder columns when none are available yet so it's always the same
  // full-table loader.
  const skeletonColumns =
    visibleColumns.length > 0
      ? visibleColumns.map((col) => ({
          ...col,
          width: widthOf(col, { hasMenuButton: col.field === menuColumn(visibleColumns), unset: 120 }),
        }))
      : (Array.from({ length: 6 }, (_, i) => ({ field: `__skeleton_col_${i}`, width: 150 })) as typeof visibleColumns)

  // Full-table skeleton — FIRST load only.
  //
  // This used to run on every server fetch, so typing in a column filter (or
  // sorting, or paging) tore the whole grid down to a skeleton and rebuilt it:
  // the list visibly "reloaded" before the filtered rows appeared. Once there
  // are rows on screen, keep showing them while the next result set is fetched
  // and swap the rows in when it lands — the header's per-field spinners
  // already signal that a search is running, so nothing is lost.
  const hasRowsOnScreen = currentData.length > 0
  // The time before the first request goes out (a page still reading its saved
  // columns, say) counts too: an empty table there would claim no records.
  // So does waiting for the column access: no heading is drawn before the grid
  // knows which columns this user may see (G-2).
  const waitingForFirstRows = serverSide ? accessPending || isUnanswered : loading
  if (waitingForFirstRows && !hasRowsOnScreen && !(infiniteScroll && loadingMore)) {
    return (
      <GridSkeleton
        columns={skeletonColumns}
        rowCount={skeletonRowCount}
        showCheckboxes={showCheckboxes}
        headerSearch={headerSearch}
        hasFoot={pagination || infiniteScroll}
        autoHeight={autoHeight}
        label={text("grid.load.loading", "Loading…")}
      />
    )
  }

  // Error state
  if (currentError) {
    return (
      <div className="medicore-grid main-grid-app">
        <FallbackToast
          show={toast.show}
          message={toast.message}
          type={toast.type}
          onClose={hideToast}
        />
        <div className="error-container" role="alert">
          {/* "Failed to load SMS log": initials stay capitals inside the sentence. */}
          <p className="error-title">
            Failed to load {title.replace(/\S+/g, (word) => (/^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase()))}
          </p>
          <p className="error-message">{currentError}</p>
          {(onRefresh || serverSide) && (
            <button type="button" className="dg-button dg-retry-button" onClick={handleRetry}>
              <RefreshCw {...MENU_ICON} />
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }

  // Don't render empty state here - let the grid handle it

  return (
    <div className="medicore-grid main-grid-app">
      {/* Fallback toast — only when the host gave no toast adapter (H-4) */}
      <FallbackToast
        show={toast.show}
        message={toast.message}
        type={toast.type}
        onClose={hideToast}
      />

      {/* Export Toolbar */}
      {showExportButtons && (
        <div className="export-toolbar">
          {isExporting && (
            <output className="export-progress">
              <LoaderCircle {...MENU_ICON} className="dg-spinner" />
              Exporting…
            </output>
          )}

          <button
            type="button"
            className="dg-button"
            onClick={(e) => {
              const button = e.currentTarget.getBoundingClientRect()
              setExportMenuAt({ x: button.left, y: button.bottom + 4 })
              setShowExportMenu(!showExportMenu)
            }}
            disabled={isExporting}
            aria-haspopup="menu"
            aria-expanded={showExportMenu}
          >
            <Download {...MENU_ICON} />
            Export
            <ChevronDown {...MENU_ICON} />
          </button>

          {showExportMenu && (
            <GridMenu
              label="Export"
              x={exportMenuAt.x}
              y={exportMenuAt.y}
              focusFirst
              onClose={() => setShowExportMenu(false)}
            >
              <GridMenuItem onSelect={() => handleExportCurrentPage("pdf")}>
                This page to PDF
              </GridMenuItem>
              <GridMenuItem onSelect={() => handleExportCurrentPage("csv")}>
                This page to CSV
              </GridMenuItem>
              <GridMenuDivider />
              <GridMenuItem onSelect={() => handleExportAllData("pdf")}>All rows to PDF</GridMenuItem>
              <GridMenuItem onSelect={() => handleExportAllData("csv")}>All rows to CSV</GridMenuItem>
            </GridMenu>
          )}
        </div>
      )}

      {/* Main grid / card view */}
      <div
        className="grid-wrapper"
        style={{
          overflow: "hidden",
          height: autoHeight ? "auto" : "100%",
          minHeight: 0,
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
          flex: autoHeight ? "0 1 auto" : 1,
        }}
      >
        {displayMode === "card" && cardRenderer ? (
          <CardGrid
            data={currentData}
            cardRenderer={cardRenderer}
            loading={serverLoading || loadingMore}
            emptyMessage={emptyMessage ?? (title ? `No ${title.toLowerCase()} found` : "No records found")}
            infiniteScroll={infiniteScroll}
            onLoadMore={handleLoadMore}
            hasMoreData={hasMoreData}
            loadingMore={loadingMore}
          />
        ) : (
          <Grid
            // G-2: the grid keeps its own copy of the columns, so a changed set
            // of permitted columns (an admin revoked one, say) remounts it.
            key={listedFieldsKey ?? "all"}
            data={currentData}
            columns={columnsWithActions}
            onRowUpdate={handleRowUpdate}
            pagination={pagination}
            pageSize={serverSide ? currentPageSize : pageSize}
            editable={editable}
            columnChooser={columnChooser}
            getRowId={getRowId}
            // Only the actions the host wired: a menu item must never be offered
            // with nothing behind it, and the grid has no view, edit or delete
            // panel of its own.
            onViewAction={onView}
            onEditAction={onEdit}
            onDeleteAction={onDelete}
            onAssignRolesAction={onAssignRoles}
            onSendInviteAction={onSendInviteAction}
            onRowDoubleClick={onRowDoubleClick}
            onRowClick={onRowClick}
            getRowClassName={getRowClassName}
            serverSide={serverSide}
            totalRecords={currentTotalRecords}
            currentPage={currentPage}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onSort={handleSort}
            onFilter={handleFilter}
            onClearAllFilters={handleClearAllFilters}
            initialSortConfig={effectiveSort}
            initialFilterConfig={effectiveFilterConfig}
            containerWidth={containerWidth}
            emptyMessage={emptyMessage}
            hostFiltered={hostFiltered}
            filterBar={filterBar}
            emptyIcon={emptyIcon}
            showCheckboxes={showCheckboxes}
            selectedRows={internalSelectedRows}
            onRowSelection={handleRowSelectionChange}
            onSelectAll={handleSelectAll}
            onSelectAllFromHeader={onSelectAll || handleSelectAll}
            headerSearch={headerSearch}
            onHeaderSearch={handleHeaderSearch}
            initialHeaderSearchConfig={headerSearchConfig}
            infiniteScroll={infiniteScroll}
            onLoadMore={handleLoadMore}
            hasMoreData={hasMoreData}
            loadingMore={loadingMore}
            isSearching={serverLoading || loadingMore}
            onColumnVisibilityChange={onColumnVisibilityChange}
            onGroupedChange={handleGroupedChange}
            columnsVersion={columnsVersion}
            onColumnWidthChange={onColumnWidthChange}
            onColumnsChange={onColumnsChange}
            initialColumnAggregates={columnAggregates}
            onAggregateChange={onAggregateChange}
            defaultGroupByColumns={defaultGroupByColumns}
            defaultGroupsExpanded={defaultGroupsExpanded}
            summaryFields={summaryFields}
            showGrandTotal={showGrandTotal}
            customContextMenuItems={customContextMenuItems}
            hideDefaultContextMenuItems={hideDefaultContextMenuItems}
            footerStats={footerStats}
            autoHeight={autoHeight}
            maxBodyHeight={maxBodyHeight}
            fitToViewport={fitToViewport}
            gridId={gridId}
          />
        )}
      </div>
    </div>
  )
}

