import React, { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from "react"
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  ShieldCheck,
  Pencil,
  Trash2,
  X,
} from "lucide-react"
import type { GridProps, GridFilterBar, SortConfig, FilterConfig, HeaderSearchConfig } from "../types/grid"
import { GridHeader } from "./GridHeader"
import { GridBody, type CustomContextMenuItem } from "./GridBody"
import { GridFooter, type AggregateType } from "./GridFooter"
import { hangFrom } from "./GridMenu"
import { spareALittle, useDrawnWidth } from "./drawnWidth"
import { hasRowActions, menuColumn, onlyOpensRow } from "./rowMenu"
import { useMediaQuery } from "../hooks/useMediaQuery"
import { ColumnChooser } from "./ColumnChooser"
import { gridFormat } from "../adapters/format"
import { activeConditions } from "../request/filters"
// G-13: no stylesheet import — the host imports `@medicore/data-grid/styles.css` once.

// ── Default footer aggregate detection ──────────────────────────────────────
// Amount / quantity numeric columns get a "sum" footer aggregate by default so
// users don't have to set it every time (matches the legacy desktop behaviour).
// Percentages/ratios and running balances are deliberately excluded — summing
// them is meaningless. A column can always override this via `defaultAggregate`,
// and a user's own footer choice (loaded from saved grid settings) wins over it.
const AMOUNT_QTY_RE =
  /(amount|\btotal\b|sub.?total|\bqty\b|quantit|\bprice\b|\bcost\b|\btax\b|discount|profit|markup|margin|\bsales\b|revenue|charge|\bfee\b|\bpaid\b|\bdue\b|\bnet\b|gross|extended|\bext\b|on.?hand)/i
const PERCENT_RE = /(%|percent|\bpct\b|\brate\b|ratio)/i

function getDefaultAggregate(col: {
  field?: string
  headerName?: string
  dataType?: string
  type?: string
  defaultAggregate?: AggregateType
}): AggregateType {
  if (col.defaultAggregate) return col.defaultAggregate
  const isNumeric = col.dataType === "number" || col.type === "number" || col.type === "currency"
  if (!isNumeric) return "none"
  const text = `${col.field || ""} ${col.headerName || ""}`
  if (PERCENT_RE.test(text)) return "none"
  return AMOUNT_QTY_RE.test(text) ? "sum" : "none"
}

// Enhanced GridProps to include action handlers
interface EnhancedGridProps extends GridProps {
  onViewAction?: (row: any) => void
  onEditAction?: (row: any) => void
  onDeleteAction?: (row: any) => void
  onSendInviteAction?: (
    row: any,
    showToastCallback: (msg: string, type: "success" | "error" | "info") => void
  ) => void
  onAssignRolesAction?: (row: any) => void
  initialSortConfig?: SortConfig | null
  initialFilterConfig?: FilterConfig
  /** @deprecated Never used by the grid; ignored. */
  containerWidth?: string
  onClearAllFilters?: () => void
  // Checkbox selection props
  showCheckboxes?: boolean
  selectedRows?: Set<string>
  onRowSelection?: (rowId: string) => void
  getRowId?: (row: any) => string
  /** @deprecated Never used by the grid; ignored (remount with a React `key`). */
  remountKey?: string | number
  /** @deprecated Never used by the grid; ignored. */
  onSelectAllFromHeader?: () => void
  onSelectAll?: () => void
  // Header search props
  headerSearch?: boolean
  onHeaderSearch?: (field: string, value: string) => void
  initialHeaderSearchConfig?: HeaderSearchConfig
  // Infinite scroll props
  infiniteScroll?: boolean
  onLoadMore?: () => void
  hasMoreData?: boolean
  loadingMore?: boolean
  // Loading state for search
  isSearching?: boolean
  // Column settings persistence callbacks
  onColumnVisibilityChange?: (field: string, visible: boolean) => void
  // The rows are, or are no longer, grouped by this field. Its column is hidden
  // while they are, yet its values are still needed.
  onGroupedChange?: (field: string, grouped: boolean) => void
  /** Goes up when `columns` replaces the table's own copy: the settings were reset. */
  columnsVersion?: number
  onColumnWidthChange?: (field: string, width: number) => void
  onColumnsChange?: (columns: any[]) => void
  // Column aggregates persistence
  initialColumnAggregates?: Map<string, AggregateType>
  onAggregateChange?: (field: string, type: AggregateType) => void
  // Default grouping columns
  defaultGroupByColumns?: Array<{ field: string; headerName: string }>
  // Whether groups should be expanded by default
  defaultGroupsExpanded?: boolean
  // Opt-in subtotal + grand total rows. See ServerGridProps for full doc.
  summaryFields?: string[]
  showGrandTotal?: boolean
  // Custom context menu items
  customContextMenuItems?: CustomContextMenuItem[]
  // Hide default context menu items (View Details, Edit Details, Delete Row)
  hideDefaultContextMenuItems?: boolean
  // Optional: called when a data row is double-clicked (e.g. drill-down)
  onRowDoubleClick?: (row: any) => void
  // Optional: called when a data row is clicked (single click)
  onRowClick?: (row: any) => void
  // Optional: returns a CSS class name for the row based on row data
  getRowClassName?: (row: any) => string
  // Footer stats to display in the records info bar (left side)
  footerStats?: Array<{ label: string; value: string }>
  // Natural-height mode for grids embedded inside forms/cards: the grid grows
  // with its rows (up to maxBodyHeight) instead of stretching to fill the
  // parent, so there's no dead space below the last row and the horizontal
  // scrollbar sits directly under the rows, above the summary footer.
  autoHeight?: boolean
  // Max height of the scrolling rows area in autoHeight mode (px).
  maxBodyHeight?: number
  // Page-filling grids (the default) clamp their rows area to the viewport so
  // the footer stays on screen. Pass false for a grid inside a frame of fixed
  // height (a card, a tab) — measured against the window, a grid below the
  // fold would otherwise collapse to the 120px floor. Ignored with autoHeight.
  fitToViewport?: boolean
  // Stable grid id — forwarded to GridHeader so the Choose-Columns modal can
  // offer a "Reset to default" action for this grid.
  gridId?: string
  // Empty state (H-5): the host's message and, optionally, its icon.
  emptyMessage?: string
  // The rows are narrowed by filters outside the grid.
  hostFiltered?: boolean
  // The host has the one "Clear filters" button, for its filters and the grid's own.
  filterBar?: GridFilterBar
  emptyIcon?: React.ReactNode
}

// Human-readable label for an active filter, e.g. "UPC contains 123" or
// "Price more than 20". The chips used to say only "UPC: 1 filter", which told
// the user nothing about what was actually being filtered. The words are the
// ones the filter panel offers (FilterDropdown).
const FILTER_OP_LABELS: Record<string, string> = {
  contains: "contains",
  notContains: "does not contain",
  like: "matches",
  notLike: "does not match",
  equals: "is",
  notEquals: "is not",
  startsWith: "starts with",
  endsWith: "ends with",
  greaterThan: "more than",
  greaterThanOrEqual: "at least",
  lessThan: "less than",
  lessThanOrEqual: "at most",
  between: "between",
  blank: "is empty",
  notBlank: "is not empty",
}

const DATE_OP_LABELS: Record<string, string> = {
  greaterThan: "after",
  greaterThanOrEqual: "on or after",
  lessThan: "before",
  lessThanOrEqual: "on or before",
}

const describeFilterConditions = (
  conditions: Array<{ value?: string; operator?: string }>,
  logic?: string,
  dataType?: string,
): string => {
  const isDate = dataType === "date" || dataType === "datetime" || dataType === "time"
  const parts = conditions.map((c) => {
    const operator = c.operator || "contains"
    const op = (isDate && DATE_OP_LABELS[operator]) || FILTER_OP_LABELS[operator] || operator
    // blank / notBlank read as a complete phrase on their own.
    if (c.operator === "blank" || c.operator === "notBlank") return op
    // A day in the clinic's own format, not the one the server is sent.
    const value = dataType === "date" && c.value ? gridFormat().date(c.value) : (c.value ?? "")
    return `${op} ${value}`.trim()
  })
  return parts.join(` ${(logic || "AND").toLowerCase()} `)
}

/**
 * The words a cell renderer drew: a status label without its dot, a name without its link. Two
 * elements side by side are two words. A component that is given its words as `label` (a status
 * cell, say) is read by that: what it will draw cannot be seen from here.
 */
const nodeText = (node: React.ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) {
    return node
      .map((part) => (React.isValidElement(part) ? ` ${nodeText(part)} ` : nodeText(part)))
      .join("")
  }
  if (!React.isValidElement<{ children?: React.ReactNode; label?: React.ReactNode }>(node)) return ""
  return nodeText(node.props.children) || nodeText(node.props.label)
}

// Estimates a reasonable default column width from the header text so columns
// aren't oversized before the user/auto-fit adjusts them. ~8px per character
// plus padding + room for the sort arrow, clamped to a sensible range.
const getResponsiveWidth = (_field: string, headerName: string) => {
  const estimated = Math.ceil((headerName?.length || 0) * 8) + 48
  return Math.max(90, Math.min(estimated, 220))
}

/** The table's own copy of the host's columns: it can be moved, resized and hidden. */
const ownColumns = (columns: GridProps["columns"]) =>
  columns.map((col) => ({
    ...col,
    visible: col.visible !== false,
    // Default to a header-aware width when none was specified.
    width: col.width || getResponsiveWidth(col.field, col.headerName),
  }))

const CONTROL_ICON = { size: 16, strokeWidth: 1.5, absoluteStrokeWidth: true, "aria-hidden": true } as const

/** The width the stylesheet's phone rules start at (Grid.css). */
const PHONE = "(max-width: 640px)"

/** The most the first column takes there, in px: about half of the screen. */
const PHONE_FIRST_COLUMN = 170

export const Grid: React.FC<EnhancedGridProps> = ({
  data,
  columns: initialColumns,
  onRowUpdate,
  pagination = false,
  pageSize = 10,
  editable = false,
  columnChooser = false,
  onViewAction,
  onEditAction,
  onDeleteAction,
  onSendInviteAction,
  onAssignRolesAction,
  serverSide = false,
  totalRecords = 0,
  currentPage = 1,
  onPageChange,
  onPageSizeChange,
  onSort,
  onFilter,
  onClearAllFilters,
  initialSortConfig,
  initialFilterConfig = {},
  showCheckboxes = false,
  selectedRows = new Set(),
  onRowSelection,
  getRowId = (row) =>
    row.itemStoreID || row.id || row.itemID || row.userId || row.userID,
  headerSearch = false,
  onHeaderSearch,
  initialHeaderSearchConfig = {},
  infiniteScroll = false,
  onLoadMore,
  hasMoreData = false,
  loadingMore = false,
  isSearching = false,
  onColumnVisibilityChange: onColumnVisibilityChangeProp,
  onGroupedChange,
  columnsVersion = 0,
  onColumnWidthChange: onColumnWidthChangeProp,
  onColumnsChange: onColumnsChangeProp,
  gridId,
  initialColumnAggregates,
  onAggregateChange: onAggregateChangeProp,
  defaultGroupByColumns = [],
  defaultGroupsExpanded = false,
  summaryFields,
  showGrandTotal = false,
  customContextMenuItems = [],
  hideDefaultContextMenuItems = false,
  onRowDoubleClick,
  onRowClick,
  getRowClassName,
  footerStats,
  autoHeight = false,
  maxBodyHeight = 420,
  fitToViewport = true,
  emptyMessage,
  hostFiltered = false,
  filterBar,
  emptyIcon,
}) => {
  const [columns, setColumns] = useState(() => ownColumns(initialColumns))

  // Collapsible top-level header bands (e.g. Tender Totals' Actual Cash / Gift).
  // A band is collapsible when any of its columns sets `groupCollapsible`. When
  // collapsed, every child column of the band is hidden except the one flagged
  // `groupSummary`, so the band shows just its running total.
  const collapsibleGroups = useMemo(() => {
    const set = new Set<string>()
    columns.forEach((c) => {
      if (c.group && c.groupCollapsible) set.add(c.group)
    })
    return set
  }, [columns])

  // Sub-group (row-2 band) collapse, keyed by sub-group label.
  const collapsibleSubGroups = useMemo(() => {
    const set = new Set<string>()
    columns.forEach((c) => {
      if (c.subGroup && c.subGroupCollapsible) set.add(c.subGroup)
    })
    return set
  }, [columns])

  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    const set = new Set<string>()
    initialColumns.forEach((c) => {
      if (c.group && c.groupCollapsible && c.groupDefaultCollapsed) set.add(c.group)
    })
    return set
  })

  const [collapsedSubGroups, setCollapsedSubGroups] = useState<Set<string>>(() => {
    const set = new Set<string>()
    initialColumns.forEach((c) => {
      if (c.subGroup && c.subGroupCollapsible && c.subGroupDefaultCollapsed) set.add(c.subGroup)
    })
    return set
  })

  const toggleGroupCollapsed = useCallback((label: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }, [])

  const toggleSubGroupCollapsed = useCallback((label: string) => {
    setCollapsedSubGroups((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }, [])

  const [groupByColumns, setGroupByColumns] = useState<
    Array<{ field: string; headerName: string }>
  >(defaultGroupByColumns)

  // Columns as they should render given the current collapse and grouping.
  // Children of a collapsed band/sub-band are forced hidden; their summary
  // column stays. A column the rows are grouped by is hidden too: the group's
  // heading says its value once. `columns` itself is left as the person set it,
  // because that is what is saved: a list grouped once used to come back
  // without the column.
  // Everything downstream (widths, header, body, footer) reads this so header
  // and body stay aligned.
  const displayColumns = useMemo(() => {
    const withCollapse =
      collapsedGroups.size === 0 && collapsedSubGroups.size === 0 && groupByColumns.length === 0
        ? columns
        : columns.map((c) => {
            const isGrouped = groupByColumns.some((grouped) => grouped.field === c.field)
            const hiddenByGroup = !!c.group && collapsedGroups.has(c.group) && !c.groupSummary
            const hiddenBySubGroup =
              !!c.subGroup && collapsedSubGroups.has(c.subGroup) && !c.subGroupSummary
            return isGrouped || hiddenByGroup || hiddenBySubGroup ? { ...c, visible: false } : c
          })

    // Frozen columns render only as a LEADING run (a pinned column with
    // unpinned ones to its left has no stable sticky offset). Pinning moves the
    // column to the front when you set it, but anything that reorders columns
    // afterwards can break that run — notably the Super-Admin column-access
    // filter, which re-sorts every column by its `sortOrder` rules on the way
    // into the grid. The pins then silently stop rendering even though they
    // saved correctly. Hoisting them here makes freezing depend only on the
    // flag, not on where the column happens to sit in the array.
    if (!withCollapse.some((c) => c.pinned === "left")) return withCollapse
    const pinned = withCollapse.filter((c) => c.pinned === "left")
    const rest = withCollapse.filter((c) => c.pinned !== "left")
    return [...pinned, ...rest]
  }, [columns, collapsedGroups, collapsedSubGroups, groupByColumns])

  // Notify the parent whenever the columns change (reorder, best-fit/autosize,
  // visibility, width) so changes persist. Without this, header-driven changes
  // live only in this component's internal state and are lost whenever the host
  // remounts the grid (e.g. ItemListPage bumps a remountKey on many actions).
  const prevColumnsRef = useRef(columns)
  useEffect(() => {
    if (prevColumnsRef.current === columns) return
    prevColumnsRef.current = columns
    if (onColumnsChangeProp) onColumnsChangeProp(columns)
  }, [columns, onColumnsChangeProp])

  // The settings were reset: take over what the host now has. Not reported
  // back, or the default would be saved as somebody's choice.
  const columnsVersionRef = useRef(columnsVersion)
  useEffect(() => {
    if (columnsVersionRef.current === columnsVersion) return
    columnsVersionRef.current = columnsVersion
    const next = ownColumns(initialColumns)
    prevColumnsRef.current = next
    setColumns(next)
  }, [columnsVersion, initialColumns])
  const [sortConfig, setSortConfig] = useState<SortConfig | null>(
    initialSortConfig || null
  )
  // The host asks for another order while the list is open (past appointments,
  // newest first): the arrow and the rows on the page follow it.
  const hostSort = initialSortConfig ? `${initialSortConfig.field} ${initialSortConfig.direction}` : ""
  const [takenSort, setTakenSort] = useState(hostSort)
  if (takenSort !== hostSort) {
    setTakenSort(hostSort)
    setSortConfig(initialSortConfig || null)
  }
  // Which column's filter dialog is open, and where. Lifted out of GridHeader so
  // the active-filter chips below the toolbar can reopen a filter for editing.
  const [activeFilterDropdown, setActiveFilterDropdown] = useState<string | null>(null)
  const [filterDropdownPosition, setFilterDropdownPosition] = useState<{
    x: number
    y: number
  } | null>(null)

  const [filterConfig, setFilterConfig] =
    useState<FilterConfig>(initialFilterConfig)
  const [headerSearchConfig, setHeaderSearchConfig] =
    useState<HeaderSearchConfig>(initialHeaderSearchConfig)
  const [localCurrentPage, setLocalCurrentPage] = useState(1)
  const [currentPageSize, setCurrentPageSize] = useState(pageSize)

  // Use server-side page state if available
  const effectiveCurrentPage = serverSide ? currentPage || 1 : localCurrentPage
  const [showColumnChooser, setShowColumnChooser] = useState(false)

  // Auto-defaults: amount/quantity numeric columns → "sum" (unless the column
  // opts out via `defaultAggregate`). Keyed by field; "none" entries are omitted.
  const defaultAggregates = useMemo(() => {
    const map = new Map<string, AggregateType>()
    for (const col of (initialColumns || [])) {
      const def = getDefaultAggregate(col as any)
      if (def !== "none") map.set((col as any).field, def)
    }
    return map
  }, [initialColumns])

  const defaultAggregatesKey = useMemo(
    () => JSON.stringify(Array.from(defaultAggregates.entries()).sort()),
    [defaultAggregates]
  )

  // State for column aggregates (footer calculations): start from the auto
  // defaults, then overlay any saved/user-provided aggregates (which win).
  const [columnAggregates, setColumnAggregates] = useState<Map<string, AggregateType>>(
    () => new Map<string, AggregateType>([...defaultAggregates, ...(initialColumnAggregates || new Map())])
  )

  // Create a stable string representation of initialColumnAggregates for dependency tracking
  const initialAggregatesKey = useMemo(() => {
    if (!initialColumnAggregates || initialColumnAggregates.size === 0) return ''
    return JSON.stringify(Array.from(initialColumnAggregates.entries()).sort())
  }, [initialColumnAggregates])

  // Re-merge whenever the columns (defaults) or the saved aggregates change
  // (e.g. columns load async, or settings arrive from the API). Saved values
  // overlay the defaults so a user's explicit choice always wins.
  useEffect(() => {
    setColumnAggregates(
      new Map<string, AggregateType>([...defaultAggregates, ...(initialColumnAggregates || new Map())])
    )
  }, [defaultAggregatesKey, initialAggregatesKey])

  // Ref for infinite scroll container
  const tableContainerRef = useRef<HTMLDivElement>(null)
  // Sentinel element at the bottom of the table; an IntersectionObserver
  // fires onLoadMore when this enters the viewport. Using IO instead of an
  // onScroll listener works regardless of WHICH element actually scrolls
  // (table container vs. page) — important because the table container's
  // `flex: 1; overflow-y: auto` only scrolls independently when its parent
  // chain has a constrained height, which isn't true on every host page.
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null)
  // Ref for footer aggregation wrapper to sync horizontal scroll
  const footerScrollRef = useRef<HTMLDivElement>(null)
  // Ref for the outermost grid container; used to compute the table's max
  // height (see effect below).
  const gridContainerRef = useRef<HTMLDivElement>(null)
  // Ref for the totals/aggregation footer; we measure its height so the
  // table-container leaves exactly enough viewport space for it to stay
  // visible at the bottom.
  const fixedFooterRef = useRef<HTMLDivElement>(null)

  // Visible inner width of the scroll container. Used to stretch columns to
  // fill the viewport when their combined width is smaller than it (so there's
  // no empty gap on the right), while still allowing a horizontal scrollbar
  // when the columns are genuinely wider than the viewport.
  const [availableWidth, setAvailableWidth] = useState(0)
  const isPhone = useMediaQuery(PHONE)
  const rowActions = {
    hideDefaultContextMenuItems,
    onViewAction,
    onEditAction,
    onDeleteAction,
    onSendInviteAction,
    customContextMenuItems,
  }
  const widthOf = useDrawnWidth({
    hasRowMenu: hasRowActions(rowActions),
    onlyOpens: onlyOpensRow(rowActions),
    headerSearch,
  })
  useEffect(() => {
    const el = tableContainerRef.current
    if (!el) return
    const update = () => setAvailableWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Effective per-column widths and the table's total width. When the columns
  // fit within the viewport their widths are scaled up proportionally to fill
  // it exactly (no right-hand gap, no scrollbar). A few pixels too many are
  // spared among the columns of words. Beyond that, raw widths are used and the
  // total exceeds the viewport so the container scrolls.
  const { columnWidths, effectiveTotalWidth } = useMemo(() => {
    const visibleCols = displayColumns.filter((col) => col.visible !== false)
    const checkboxW = showCheckboxes ? 50 : 0
    const menuField = menuColumn(visibleCols)
    const wanted = visibleCols.map((c) => widthOf(c, { hasMenuButton: c.field === menuField }))
    const drawn = availableWidth > 0 ? spareALittle(visibleCols, wanted, availableWidth - checkboxW) : wanted
    const rawDataTotal = drawn.reduce((s, width) => s + width, 0)
    const rawTotal = checkboxW + rawDataTotal
    const widths: Record<string, number> = {}

    if (availableWidth > 0 && rawTotal < availableWidth && rawDataTotal > 0) {
      const target = availableWidth - checkboxW
      const scale = target / rawDataTotal
      let acc = 0
      visibleCols.forEach((c, i) => {
        const w = Math.floor(drawn[i] * scale)
        widths[c.field] = w
        acc += w
      })
      // Put the rounding remainder into the last column so the columns sum to
      // exactly the available width.
      const last = visibleCols[visibleCols.length - 1]
      if (last) widths[last.field] += target - acc
      return { columnWidths: widths, effectiveTotalWidth: availableWidth }
    }

    visibleCols.forEach((c, i) => {
      widths[c.field] = drawn[i]
    })
    // On a phone the first column stays put while the others scroll past it
    // (below), so it may not take the whole screen for itself. Only the drawn
    // width changes; the saved one is the user's own.
    const first = visibleCols[0]
    // Beside its "More" button, where it carries that.
    const most = first
      ? PHONE_FIRST_COLUMN + widthOf(first, { hasMenuButton: first.field === menuField }) - widthOf(first)
      : 0
    if (isPhone && first && widths[first.field] > most) {
      // Never so narrow that the columns stop filling the screen.
      const spared = Math.min(widths[first.field] - most, rawTotal - availableWidth)
      widths[first.field] -= spared
      return { columnWidths: widths, effectiveTotalWidth: rawTotal - spared }
    }
    return { columnWidths: widths, effectiveTotalWidth: rawTotal }
  }, [displayColumns, showCheckboxes, availableWidth, isPhone, widthOf])

  // Sticky `left` offset for each column in the frozen (pinned-left) run, keyed
  // by field. Computed here — not in GridHeader/GridBody — because this is the
  // only place that knows BOTH inputs the offsets depend on:
  //   * the checkbox column, which is itself sticky at left:0 and 50px wide, so
  //     the frozen run has to start after it (otherwise pinned columns slide
  //     underneath it and their leading characters are clipped);
  //   * `columnWidths`, the widths actually rendered into the colgroup, which
  //     are scaled up from `column.width` whenever the columns fit the viewport.
  // Both renderers previously recomputed this from raw `column.width` starting
  // at 0, so the frozen block sat 50px too far left and drifted once scaling
  // applied.
  const pinnedLeftOffsets = useMemo(() => {
    const offsets: Record<string, number> = {}
    const visibleCols = displayColumns.filter((col) => col.visible !== false)
    let runningLeft = showCheckboxes ? 50 : 0
    // A phone shows two or three columns at a time: the first one names the
    // row, so it stays on screen even when nobody pinned it. Two frozen
    // columns would leave no room for the rest, so there it is only the first.
    if (isPhone) {
      const first = visibleCols[0]
      return first ? { [first.field]: runningLeft } : offsets
    }
    for (const col of visibleCols) {
      if (col.pinned !== "left") break
      offsets[col.field] = runningLeft
      runningLeft += columnWidths[col.field] ?? col.width ?? 95
    }
    return offsets
  }, [displayColumns, columnWidths, showCheckboxes, isPhone])

  // Force the scrollable table container to fit the viewport so the totals
  // footer below it is ALWAYS visible. The flex chain
  // (`grid-wrapper.flex-col` + `table-container.flex:1`) is supposed to do
  // this, but on host pages where the parent height isn't fully
  // constrained the table simply grows tall and the whole page scrolls —
  // which pushes the totals bar off-screen. This effect overrides that
  // failure mode by directly computing `viewport - table_top - footer`
  // and applying it as max-height. Recomputes on resize and when the
  // footer's own height changes (e.g. it grows when aggregates appear).
  useEffect(() => {
    const tableEl = tableContainerRef.current
    if (!tableEl) return

    // autoHeight grids cap themselves at maxBodyHeight (see the container's
    // style); framed grids take the frame's height through the flex chain.
    if (autoHeight || !fitToViewport) {
      tableEl.style.maxHeight = autoHeight ? `${maxBodyHeight}px` : ""
      return
    }

    // The viewport measurement below can't see the chrome BETWEEN the grid and
    // the bottom of the screen — most commonly the host page's own bottom
    // padding (Items uses 14px) — so the grid ends up that much too tall and
    // the app's content area scrolls by a sliver.
    //
    // Measure that chrome from STATIC CSS (padding/border of the ancestors up to
    // the page's scroll container), never from live geometry. Anything read via
    // getBoundingClientRect here would move as a RESULT of resizing the grid:
    // shrink the grid → the page's scrollbar disappears → the page jumps back to
    // scrollTop 0 → the table's own `top` shifts → the next ResizeObserver pass
    // computes a smaller height → shrink again. That feedback is what made the
    // grid walk itself down a few rows at a time. Padding and border widths
    // don't change when we resize, so this can't feed back.
    const chromeBelowGrid = () => {
      let extra = 0
      let el = tableEl.parentElement
      while (el) {
        const cls = typeof el.className === "string" ? el.className : ""
        const isGridInternal = /\bgrid-(wrapper|container|table-container)\b/.test(cls)
        const s = getComputedStyle(el)
        if (!isGridInternal) {
          extra += (parseFloat(s.paddingBottom) || 0) + (parseFloat(s.borderBottomWidth) || 0)
          // Stop at the page's scroll container — chrome outside it is already
          // accounted for by the table's position on screen.
          if (/(auto|scroll)/.test(s.overflowY)) break
        }
        el = el.parentElement
      }
      return extra
    }

    const apply = () => {
      const rect = tableEl.getBoundingClientRect()
      const footerH = fixedFooterRef.current?.getBoundingClientRect().height ?? 0
      // 4px buffer to avoid sub-pixel rounding artifacts that could
      // produce a 1px page scrollbar.
      const available = Math.max(
        120,
        window.innerHeight - rect.top - footerH - chromeBelowGrid() - 4,
      )
      tableEl.style.maxHeight = `${available}px`
    }

    apply()

    const ro = new ResizeObserver(apply)
    ro.observe(tableEl)
    if (fixedFooterRef.current) ro.observe(fixedFooterRef.current)
    if (gridContainerRef.current) ro.observe(gridContainerRef.current)
    window.addEventListener("resize", apply)

    return () => {
      ro.disconnect()
      window.removeEventListener("resize", apply)
    }
  }, [autoHeight, fitToViewport, maxBodyHeight])
  // Ref to track previous scroll left position to detect horizontal scroll
  const lastScrollLeftRef = useRef<number>(0)
  // Flag to prevent infinite scroll sync loop
  const isScrollingSyncRef = useRef<boolean>(false)

  // Infinite scroll handler - only triggers on vertical scroll, not horizontal
  const handleInfiniteScroll = useCallback(() => {
    if (!infiniteScroll || !onLoadMore || loadingMore || !hasMoreData) return

    const container = tableContainerRef.current
    if (!container) return

    const { scrollTop, scrollLeft, scrollHeight, clientHeight } = container

    // Check if this is a horizontal scroll only (scrollLeft changed)
    const scrollLeftChanged = scrollLeft !== lastScrollLeftRef.current
    lastScrollLeftRef.current = scrollLeft

    // If only horizontal scrolling (scrollLeft changed but we're at top), don't trigger load more
    if (scrollLeftChanged && scrollTop < 10) {
      return
    }

    const scrollThreshold = 600 // pixels from bottom to trigger load
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight

    if (distanceFromBottom < scrollThreshold) {
      onLoadMore()
    }
  }, [infiniteScroll, onLoadMore, loadingMore, hasMoreData])

  // Sync horizontal scroll between main table and footer
  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (isScrollingSyncRef.current) return

    const target = e.currentTarget
    if (footerScrollRef.current) {
      isScrollingSyncRef.current = true
      footerScrollRef.current.scrollLeft = target.scrollLeft
      setTimeout(() => {
        isScrollingSyncRef.current = false
      }, 10)
    }

    // Also handle infinite scroll if enabled
    if (infiniteScroll) {
      handleInfiniteScroll()
    }
  }, [infiniteScroll, handleInfiniteScroll])

  // Sync footer scroll back to main table
  const handleFooterScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (isScrollingSyncRef.current) return

    const target = e.currentTarget
    if (tableContainerRef.current) {
      isScrollingSyncRef.current = true
      tableContainerRef.current.scrollLeft = target.scrollLeft
      setTimeout(() => {
        isScrollingSyncRef.current = false
      }, 10)
    }
  }, [])

  // Infinite-scroll trigger via IntersectionObserver on a bottom sentinel.
  //
  // Why not just rely on the onScroll handler attached to the table container?
  // Because that container's `flex: 1; overflow-y: auto` only produces an
  // independent scrollbar when its parent chain has a constrained height.
  // On pages where the parent lets content flow (the common case here), the
  // *page* scrolls — not the container — so the container's `onScroll` event
  // never fires and infinite scroll silently breaks. The previous code masked
  // this by greedily auto-fetching pages until the table grew taller than the
  // viewport (a runaway loop). IO observes the sentinel against the viewport
  // by default, so it works whichever element actually scrolls.
  useEffect(() => {
    if (!infiniteScroll || !onLoadMore || !hasMoreData || loadingMore) return
    const sentinel = loadMoreSentinelRef.current
    if (!sentinel) return
    // Skip the very first paint (no data yet) — wait for the initial fetch
    // to land so we don't immediately request page 2 before page 1 renders.
    if (data.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry?.isIntersecting) {
          onLoadMore()
        }
      },
      {
        // Fire a bit before the sentinel actually reaches the viewport so the
        // next page is in flight by the time the user hits the bottom.
        rootMargin: "600px",
        threshold: 0,
      },
    )

    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [infiniteScroll, onLoadMore, hasMoreData, loadingMore, data.length])

  // Update filter config when initial filter config changes
  // Use JSON comparison to avoid unnecessary updates from object reference changes
  const initialFilterConfigStr = useMemo(() => JSON.stringify(initialFilterConfig), [initialFilterConfig])
  React.useEffect(() => {
    const parsedConfig = JSON.parse(initialFilterConfigStr)
    if (parsedConfig && Object.keys(parsedConfig).length > 0) {
      setFilterConfig(parsedConfig)
    }
  }, [initialFilterConfigStr])

  // Both used to travel as events on the window, which every grid on the page
  // heard: grouping one list grouped the list beside it as well.
  const handleGroupBy = (field: string, headerName: string) => {
    setGroupByColumns((prev) =>
      prev.some((col) => col.field === field) ? prev : [...prev, { field, headerName }]
    )
    onGroupedChange?.(field, true)
  }

  const handleColumnResize = (field: string, width: number) => {
    setColumns((prev) =>
      prev.map((col) => (col.field === field ? { ...col, width } : col))
    )
    // Also call the specific width change callback
    onColumnWidthChangeProp?.(field, width)
  }

  const filteredData = useMemo(() => {
    // In server-side mode the rows handed to us are ALREADY the filtered result
    // set, so filtering them again here is not just redundant — it's wrong. It
    // re-applies the conditions to one loaded page of a much larger result set,
    // so the grid shows "matches" drawn from 50 rows out of thousands while the
    // footer totals describe something else entirely. It also masked the server
    // returning nothing (WEB-318): stale rows left on screen would be filtered
    // locally and look like a working filter.
    //
    // The local path below still runs for client-side grids (`serverSide` false,
    // the default), where the page supplies every row up front — e.g. the Add
    // Item grid on the Receive Order form.
    if (serverSide) return data

    return data.filter((row) => {
      // First apply header search filtering (simple contains search)
      const passesHeaderSearch = Object.entries(headerSearchConfig).every(
        ([field, searchValue]) => {
          if (!searchValue || searchValue.trim() === "") return true
          const cellValue = row[field]?.toString().toLowerCase() || ""
          return cellValue.includes(searchValue.toLowerCase().trim())
        }
      )

      if (!passesHeaderSearch) return false

      // Then apply advanced filter conditions
      return Object.entries(filterConfig).every(([field, filter]) => {
        if (!filter?.conditions || filter.conditions.length === 0) return true

        const cellValue = row[field]?.toString().toLowerCase() || ""

        const evaluateCondition = (condition: any) => {
          const column = columns.find((col) => col.field === field)
          const originalValue = row[field]
          const filterValue = condition.value

          // Handle blank/not blank operators
          if (condition.operator === "blank") {
            return (
              originalValue == null ||
              originalValue === "" ||
              originalValue === undefined
            )
          }
          if (condition.operator === "notBlank") {
            return (
              originalValue != null &&
              originalValue !== "" &&
              originalValue !== undefined
            )
          }

          // Handle numeric operators
          if (column?.dataType === "number") {
            const numValue = Number(originalValue)
            const numFilterValue = Number(filterValue)

            if (isNaN(numValue) || isNaN(numFilterValue)) {
              return false
            }

            switch (condition.operator) {
              case "equals":
                return numValue === numFilterValue
              case "notEquals":
                return numValue !== numFilterValue
              case "greaterThan":
                return numValue > numFilterValue
              case "greaterThanOrEqual":
                return numValue >= numFilterValue
              case "lessThan":
                return numValue < numFilterValue
              case "lessThanOrEqual":
                return numValue <= numFilterValue
              default:
                return false
            }
          }

          // Handle date, time, and datetime operators
          if (
            column?.dataType === "date" ||
            column?.dataType === "time" ||
            column?.dataType === "datetime"
          ) {
            const dateValue = new Date(originalValue)
            const filterDateValue = new Date(filterValue)

            if (
              isNaN(dateValue.getTime()) ||
              isNaN(filterDateValue.getTime())
            ) {
              return false
            }

            switch (condition.operator) {
              case "equals":
                return dateValue.getTime() === filterDateValue.getTime()
              case "notEquals":
                return dateValue.getTime() !== filterDateValue.getTime()
              case "greaterThan":
                return dateValue.getTime() > filterDateValue.getTime()
              case "greaterThanOrEqual":
                return dateValue.getTime() >= filterDateValue.getTime()
              case "lessThan":
                return dateValue.getTime() < filterDateValue.getTime()
              case "lessThanOrEqual":
                return dateValue.getTime() <= filterDateValue.getTime()
              default:
                return false
            }
          }

          // Handle boolean operators
          if (column?.dataType === "boolean") {
            const boolValue = Boolean(originalValue)
            const filterBoolValue = filterValue.toLowerCase() === "true"

            switch (condition.operator) {
              case "equals":
                return boolValue === filterBoolValue
              case "notEquals":
                return boolValue !== filterBoolValue
              default:
                return false
            }
          }

          // Handle string operators (default)
          switch (condition.operator) {
            case "contains":
              return cellValue.includes(filterValue.toLowerCase())
            case "notContains":
              return !cellValue.includes(filterValue.toLowerCase())
            case "equals":
              return cellValue === filterValue.toLowerCase()
            case "notEquals":
              return cellValue !== filterValue.toLowerCase()
            case "startsWith":
              return cellValue.startsWith(filterValue.toLowerCase())
            case "endsWith":
              return cellValue.endsWith(filterValue.toLowerCase())
            case "like":
              const likeRegex = new RegExp(
                filterValue.toLowerCase().replace(/\*/g, ".*"),
                "i"
              )
              return likeRegex.test(cellValue)
            case "notLike":
              const notLikeRegex = new RegExp(
                filterValue.toLowerCase().replace(/\*/g, ".*"),
                "i"
              )
              return !notLikeRegex.test(cellValue)
            default:
              return false
          }
        }

        if (filter.logic === "OR") {
          return filter.conditions.some(evaluateCondition)
        } else {
          return filter.conditions.every(evaluateCondition)
        }
      })
    })
  }, [data, filterConfig, headerSearchConfig, serverSide])

  const groupedData = useMemo(() => {
    // Helper — sum the configured summary fields over a slice of rows.
    // Coerces any non-numeric / null cells to 0 so a partial dataset
    // never explodes with NaN totals.
    const sumFields = (rows: any[]) => {
      const totals: Record<string, number> = {}
      if (!summaryFields || summaryFields.length === 0) return totals
      for (const f of summaryFields) totals[f] = 0
      for (const row of rows) {
        for (const f of summaryFields) {
          const v = row[f]
          const n = typeof v === "number" ? v : Number(v)
          if (!Number.isNaN(n) && Number.isFinite(n)) totals[f] += n
        }
      }
      return totals
    }

    // Path 1 — no grouping. Only emit a grand-total row at the end
    // if the host opted into showGrandTotal AND gave us fields to sum.
    if (groupByColumns.length === 0) {
      if (showGrandTotal && summaryFields && summaryFields.length > 0 && filteredData.length > 0) {
        return [
          ...filteredData,
          {
            __isGrandTotal: true,
            __totals: sumFields(filteredData),
          },
        ]
      }
      return filteredData
    }

    // Path 2 — grouped. Bucket rows by group key, then weave together
    // group header + rows + (optional) group footer subtotal.
    const groups: { [key: string]: any[] } = {}
    // "No" and 0 are answers; only a cell with nothing in it is unknown.
    const known = (value: unknown) => value !== null && value !== undefined && value !== ""
    filteredData.forEach((row) => {
      const groupKey = groupByColumns
        .map((col) => (known(row[col.field]) ? row[col.field] : "Unknown"))
        .join(" | ")
      if (!groups[groupKey]) {
        groups[groupKey] = []
      }
      groups[groupKey].push(row)
    })

    // A group is named with the words its cells show ("With the doctor"), not
    // the value the server stores for them ("inConsultation").
    const labelOf = (row: any): string =>
      groupByColumns
        .map((col) => {
          const value = row[col.field]
          if (!known(value)) return "Unknown"
          const renderer = columns.find((c) => c.field === col.field)?.cellRenderer
          const shown = renderer ? nodeText(renderer(value, row)).replace(/\s+/g, " ").trim() : ""
          if (shown) return shown
          return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)
        })
        .join(" | ")

    const wantSummary = !!summaryFields && summaryFields.length > 0
    const result: any[] = []
    Object.entries(groups).forEach(([groupKey, groupRows]) => {
      const groupLabel = labelOf(groupRows[0])
      // Group header (existing behaviour)
      result.push({
        __isGroupHeader: true,
        __groupKey: groupKey,
        __groupLabel: groupLabel,
        __groupCount: groupRows.length,
        __groupColumns: groupByColumns,
      })
      // Group rows
      result.push(...groupRows)
      // Group footer subtotal — opt-in via summaryFields. Mirrors
      // legacy desktop "{Store} Total" band under each store group
      // in the Tax-By-Store and Tax-Collected reports.
      if (wantSummary) {
        result.push({
          __isGroupFooter: true,
          __groupKey: groupKey,
          __groupLabel: groupLabel,
          __groupColumns: groupByColumns,
          __totals: sumFields(groupRows),
        })
      }
    })

    // Grand total row at the very bottom. Opt-in via showGrandTotal.
    if (showGrandTotal && wantSummary && filteredData.length > 0) {
      result.push({
        __isGrandTotal: true,
        __totals: sumFields(filteredData),
      })
    }

    return result
  }, [filteredData, groupByColumns, columns, summaryFields, showGrandTotal])

  const sortedData = useMemo(() => {
    if (!sortConfig) return groupedData

    return [...groupedData].sort((a, b) => {
      // Don't sort group headers / footers / grand-total pseudo-rows
      if (a.__isGroupHeader || b.__isGroupHeader) return 0
      if (a.__isGroupFooter || b.__isGroupFooter) return 0
      if (a.__isGrandTotal || b.__isGrandTotal) return 0

      const aValue = a[sortConfig.field]
      const bValue = b[sortConfig.field]

      if (aValue < bValue) return sortConfig.direction === "asc" ? -1 : 1
      if (aValue > bValue) return sortConfig.direction === "asc" ? 1 : -1
      return 0
    })
  }, [groupedData, sortConfig])

  const paginatedData = useMemo(() => {
    if (!pagination) return sortedData

    // For server-side pagination, data is already paginated
    if (serverSide) return sortedData

    const startIndex = (effectiveCurrentPage - 1) * currentPageSize
    const endIndex = startIndex + currentPageSize
    return sortedData.slice(startIndex, endIndex)
  }, [
    sortedData,
    effectiveCurrentPage,
    currentPageSize,
    pagination,
    serverSide,
  ])

  /**
   * A header click toggles asc → desc → none. The column menu passes an
   * explicit direction instead (`null` = "Clear Sort"), so "Sort Descending"
   * really asks the server for descending — it used to send the toggle's next
   * step while only the header icon showed the menu's choice.
   */
  const handleSort = (
    field: string,
    preventApiCall: boolean = false,
    explicitDirection?: "asc" | "desc" | null
  ) => {
    // Don't trigger sorting if this is called during a resize operation
    if (preventApiCall) {
      return
    }

    const nextDirection =
      explicitDirection !== undefined
        ? explicitDirection
        : sortConfig?.field === field
          ? sortConfig.direction === "asc"
            ? "desc"
            : null
          : "asc"

    if (serverSide && onSort) {
      // For server-side sorting, delegate to parent
      onSort(field, nextDirection)
    }
    setSortConfig(nextDirection ? { field, direction: nextDirection } : null)
  }

  const handleFilter = (field: string, conditions: any[], logic: any) => {
    // G-12: value-less conditions (blank / notBlank) count as active.
    const active = activeConditions(conditions)
    // Update local filter config first
    setFilterConfig((prev) => {
      const newConfig = { ...prev }
      if (active.length > 0) {
        newConfig[field] = { conditions: active, logic }
      } else {
        delete newConfig[field]
      }
      return newConfig
    })

    if (serverSide && onFilter) {
      // For server-side filtering, delegate to parent
      onFilter(field, conditions, logic)
    }

    if (!serverSide) {
      setLocalCurrentPage(1)
    }
  }

  const handleColumnVisibilityChange = (field: string, visible: boolean) => {
    setColumns((prev) =>
      prev.map((col) => (col.field === field ? { ...col, visible } : col))
    )
    // Also call the specific visibility change callback
    if (onColumnVisibilityChangeProp) {
      onColumnVisibilityChangeProp(field, visible)
    }
  }

  // Handle aggregate type change for a column
  const handleAggregateChange = useCallback((field: string, type: AggregateType) => {
    setColumnAggregates((prev) => {
      const newMap = new Map(prev)
      if (type === "none") {
        newMap.delete(field)
      } else {
        newMap.set(field, type)
      }
      return newMap
    })
    // Notify parent for persistence
    if (onAggregateChangeProp) {
      onAggregateChangeProp(field, type)
    }
  }, [onAggregateChangeProp])

  const handleHeaderSearch = useCallback(
    (field: string, value: string) => {
      // Update local header search config
      setHeaderSearchConfig((prev) => {
        const newConfig = { ...prev }
        if (value.trim()) {
          newConfig[field] = value
        } else {
          delete newConfig[field]
        }
        return newConfig
      })

      // If server-side and callback provided, delegate to parent
      if (serverSide && onHeaderSearch) {
        onHeaderSearch(field, value)
      }

      // Reset to first page when searching
      if (!serverSide) {
        setLocalCurrentPage(1)
      }
    },
    [serverSide, onHeaderSearch]
  )

  const handleRemoveGroupBy = (field: string) => {
    setGroupByColumns((prev) => prev.filter((col) => col.field !== field))
    onGroupedChange?.(field, false)
  }

  const handlePageSizeChange = (newPageSize: number) => {
    setCurrentPageSize(newPageSize)

    if (serverSide && onPageSizeChange) {
      onPageSizeChange(newPageSize)
    } else {
      setLocalCurrentPage(1) // Reset to first page when changing page size
    }
  }

  const totalPages = serverSide
    ? Math.ceil((totalRecords || 0) / currentPageSize)
    : Math.ceil(sortedData.length / currentPageSize)

  // Real data-row count for the footer "of N records" display. Excludes the
  // injected group-header / group-footer / grand-total pseudo-rows so grouped
  // grids don't over-count (the header/API count only counts data rows).
  const dataRowCount = sortedData.filter(
    (row: any) => !row.__isGroupHeader && !row.__isGroupFooter && !row.__isGrandTotal
  ).length

  // Enhanced checkbox selection logic using itemStoreID directly.
  // Exclude every pseudo-row (group header / group footer subtotal /
  // grand total) so checkboxes and "select all" only operate on real
  // data rows.
  const currentPageData = paginatedData.filter(
    (row) => !row.__isGroupHeader && !row.__isGroupFooter && !row.__isGrandTotal
  )

  // Get itemStoreIDs for current page rows
  const currentPageRowIds = currentPageData.map(
    (row) => getRowId(row) || `fallback_${Math.random()}`
  )
  const selectedPageRows = currentPageRowIds.filter((id) =>
    selectedRows.has(id)
  )
  const isAllSelected =
    currentPageRowIds.length > 0 &&
    selectedPageRows.length === currentPageRowIds.length
  const isIndeterminate =
    selectedPageRows.length > 0 &&
    selectedPageRows.length < currentPageRowIds.length

  const handleSelectAll = () => {
    if (!onRowSelection) return

    if (isAllSelected) {
      // Deselect all rows on current page
      currentPageRowIds.forEach((id) => {
        if (selectedRows.has(id)) {
          onRowSelection(id)
        }
      })
    } else {
      // Select all rows on current page
      currentPageRowIds.forEach((id) => {
        if (!selectedRows.has(id)) {
          onRowSelection(id)
        }
      })
    }
  }


  // The totals row is drawn only when a column on screen has a total to show.
  const hasTotals = displayColumns.some(
    (col) =>
      col.visible !== false &&
      col.dataType !== "actions" &&
      (columnAggregates.get(col.field) ?? "none") !== "none"
  )

  // The first total may be chosen while the table is scrolled sideways: the row
  // starts where the table stands, or the figure is under another column.
  useLayoutEffect(() => {
    if (hasTotals && footerScrollRef.current && tableContainerRef.current) {
      footerScrollRef.current.scrollLeft = tableContainerRef.current.scrollLeft
    }
  }, [hasTotals])

  const isFiltered =
    Object.values(filterConfig).some((filter) => activeConditions(filter?.conditions).length > 0) ||
    Object.values(headerSearchConfig).some((value) => !!value?.trim())

  // Grid keeps its own copy of filterConfig, so clearing only the parent's
  // state left the chips on screen while the data had already been refetched
  // unfiltered — the filter looked stuck.
  const clearFilters = () => {
    setFilterConfig({})
    setHeaderSearchConfig({})
    setActiveFilterDropdown(null)
    if (serverSide && onClearAllFilters) {
      onClearAllFilters()
      return
    }
    Object.keys(filterConfig).forEach((field) => handleFilter(field, [], "AND"))
    if (serverSide && onHeaderSearch) {
      Object.keys(headerSearchConfig).forEach((field) => onHeaderSearch(field, ""))
    }
  }

  // The host's button says what is set here too, and clears it.
  const clearLatest = useRef(clearFilters)
  clearLatest.current = clearFilters
  useEffect(() => {
    if (!filterBar) return
    filterBar.onFiltered(isFiltered)
    filterBar.clear.current = () => clearLatest.current()
  }, [filterBar, isFiltered])
  const clearEverything = () => {
    clearFilters()
    filterBar?.onClear()
  }

  const goToPage = (page: number) =>
    serverSide && onPageChange ? onPageChange(page) : setLocalCurrentPage(page)

  // The one line at the foot: "20 of 353", or "101 to 200 of 353" by page.
  const countText = (() => {
    const count = (value: number) => gridFormat().number(value)
    const total = serverSide ? totalRecords || 0 : dataRowCount
    if (infiniteScroll) return `${count(data.length)} of ${count(total)}`
    if (total === 0) return `${count(0)} of ${count(0)}`
    const from = (effectiveCurrentPage - 1) * currentPageSize + 1
    const to = Math.min(effectiveCurrentPage * currentPageSize, total)
    return `${count(from)} to ${count(to)} of ${count(total)}`
  })()

  /** One icon button of the actions column. */
  const rowAction = (
    kind: "view" | "edit" | "roles" | "delete",
    label: string,
    icon: React.ReactNode,
    run: () => void
  ) => (
    <button
      type="button"
      className={`action-button action-button-${kind}`}
      onClick={(e) => {
        e.stopPropagation()
        run()
      }}
      title={label}
      aria-label={label}
    >
      {icon}
    </button>
  )

  const ActionButtons: React.FC<{ row: any }> = ({ row }) => (
    <div className="action-buttons-container">
      {onViewAction &&
        rowAction("view", "View details", <Eye {...CONTROL_ICON} />, () => onViewAction(row))}
      {onEditAction &&
        rowAction("edit", "Edit record", <Pencil {...CONTROL_ICON} />, () => onEditAction(row))}
      {onAssignRolesAction &&
        rowAction("roles", "Assign roles", <ShieldCheck {...CONTROL_ICON} />, () =>
          onAssignRolesAction(row)
        )}
      {onDeleteAction &&
        rowAction("delete", "Delete record", <Trash2 {...CONTROL_ICON} />, () => onDeleteAction(row))}
    </div>
  )

  return (
    <div
      // `medicore-grid` scopes the package stylesheet (G-7) when Grid is used on
      // its own; inside ServerGrid it is already within one.
      className="medicore-grid grid-container"
      ref={gridContainerRef}
      // .grid-container's CSS asks for height:100%, but every ancestor up to the
      // page is sized by flex-grow — their specified height stays `auto`, so the
      // percentage resolves to auto and this box falls back to its content height.
      // flex:1 is what actually claims the leftover space. autoHeight grids
      // (embedded in forms) must keep growing naturally, so they opt out.
      style={autoHeight ? undefined : { flex: 1, minHeight: 0 }}
      // The drag-area / table lookups below are scoped to THIS grid: a
      // document-wide query found the first grid on the page instead.
      onDragStart={() => {
        // Show drag area when a column header starts being dragged
        const dragArea = gridContainerRef.current?.querySelector<HTMLElement>('.grid-drag-area')
        if (!dragArea) return
        // It opens under the headings, over the first rows. In their place it
        // pushed them down, and a heading dragged straight sideways was dropped
        // on it: the column was grouped and hidden instead of moved.
        const headings = gridContainerRef.current?.querySelector<HTMLElement>('.grid-table thead')
        dragArea.style.top = `${headings?.offsetHeight ?? 0}px`
        dragArea.classList.add('drag-active')
      }}
      onDragEnd={() => {
        // Hide drag area when drag ends (if no groups/filters)
        const dragArea = gridContainerRef.current?.querySelector('.grid-drag-area')
        if (dragArea) dragArea.classList.remove('drag-active')
      }}
      onDragOver={(e) => {
        // Check if we're outside the grid table area
        const gridTable = gridContainerRef.current?.querySelector(".grid-table")
        if (gridTable) {
          const rect = gridTable.getBoundingClientRect()
          const isOutside =
            e.clientY < rect.top ||
            e.clientY > rect.bottom ||
            e.clientX < rect.left ||
            e.clientX > rect.right

          if (isOutside) {
            e.preventDefault()
            e.dataTransfer.dropEffect = "move"
          }
        }
      }}
      onDrop={(e) => {
        // Check if we're outside the grid table area
        const gridTable = gridContainerRef.current?.querySelector(".grid-table")
        if (gridTable) {
          const rect = gridTable.getBoundingClientRect()
          const isOutside =
            e.clientY < rect.top ||
            e.clientY > rect.bottom ||
            e.clientX < rect.left ||
            e.clientX > rect.right

          if (isOutside) {
            e.preventDefault()
            const draggedField = e.dataTransfer.getData("text/plain")

            if (draggedField) {
              handleColumnVisibilityChange(draggedField, false)
            }
          }
        }
      }}
    >
      <div
        className="grid-wrapper grid-wrapper-inner"
        style={{
          height: autoHeight ? "auto" : "100%",
          // Same reason as .grid-container above: the percentage height is inert
          // in a flex-grown chain, so claim the space with flex instead. autoHeight
          // keeps its content-driven sizing (and its min-content floor) untouched.
          flex: autoHeight ? "0 1 auto" : 1,
          ...(autoHeight ? {} : { minHeight: 0 }),
          display: "flex",
          flexDirection: "column",
          margin: "0",
          padding: "0",
        }}
      >
        <div
          className={`grid-drag-area${groupByColumns.length > 0 ? ' has-groups' : ''}${Object.keys(filterConfig).length > 0 ? ' has-filters' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = "move"
            e.currentTarget.classList.add("drag-over")
          }}
          onDragLeave={(e) => {
            // Only remove drag-over if we're actually leaving the drop zone
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              e.currentTarget.classList.remove("drag-over")
            }
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.classList.remove("drag-over")

            // Try to get column data from different data transfer types
            let columnData = null

            try {
              const columnJson = e.dataTransfer.getData("application/column")
              if (columnJson) {
                columnData = JSON.parse(columnJson)
              }
            } catch {
              // Fallback to plain text
              const draggedField = e.dataTransfer.getData("text/plain")
              const draggedColumn = columns.find(
                (col) => col.field === draggedField
              )
              if (draggedColumn) {
                columnData = {
                  field: draggedField,
                  headerName: draggedColumn.headerName,
                }
              }
            }

            if (columnData) handleGroupBy(columnData.field, columnData.headerName)
          }}
        >
          {groupByColumns.length === 0 &&
          Object.keys(filterConfig).length === 0 ? (
            <span className="drag-text">Drop a column here to group the rows by it</span>
          ) : (
            <div className="drag-area-groups">
              {/* Show group by columns */}
              {groupByColumns.length > 0 && (
                <>
                  <span className="drag-text">Grouped by</span>
                  {groupByColumns.map((col) => (
                    <div key={col.field} className="drag-area-group-tag">
                      <span>{col.headerName}</span>
                      <button
                        type="button"
                        className="drag-area-group-remove"
                        onClick={() => handleRemoveGroupBy(col.field)}
                        title={`Remove ${col.headerName} grouping`}
                        aria-label={`Remove ${col.headerName} grouping`}
                      >
                        <X {...CONTROL_ICON} size={14} />
                      </button>
                    </div>
                  ))}
                </>
              )}

              {/* Show active filters */}
              {Object.keys(filterConfig).length > 0 && (
                <>
                  <span className="drag-text">Filters</span>
                  {Object.entries(filterConfig).map(([field, config]) => {
                    const column = columns.find((col) => col.field === field)
                    // G-12: a blank / not-blank condition has no value but is active.
                    const chipConditions = activeConditions(config?.conditions)

                    if (chipConditions.length === 0) return null

                    const label = describeFilterConditions(
                      chipConditions,
                      config?.logic,
                      column?.dataType,
                    )

                    return (
                      <div key={field} className="active-filter-chip">
                        {/* The chip body reopens the filter for editing —
                            previously the only way back in was to find the
                            column and right-click it again. */}
                        <button
                          type="button"
                          className="active-filter-chip-label"
                          onClick={(e) => {
                            setFilterDropdownPosition(hangFrom(e.currentTarget))
                            setActiveFilterDropdown(field)
                          }}
                          title={`Edit filter: ${column?.headerName || field} ${label}`}
                        >
                          <span className="active-filter-chip-field">
                            {column?.headerName || field}
                          </span>
                          <span className="active-filter-chip-detail">{label}</span>
                        </button>
                        <button
                          type="button"
                          className="active-filter-chip-remove"
                          onClick={() => handleFilter(field, [], "AND")}
                          title={`Remove ${column?.headerName || field} filter`}
                          aria-label={`Remove ${column?.headerName || field} filter`}
                        >
                          <X {...CONTROL_ICON} size={14} />
                        </button>
                      </div>
                    )
                  })}
                </>
              )}

              {/* Clear all button */}
              {!filterBar && (groupByColumns.length > 0 ||
                Object.keys(filterConfig).length > 0) && (
                <button
                  type="button"
                  className="drag-area-clear-all"
                  onClick={() => {
                    groupByColumns.forEach((col) => onGroupedChange?.(col.field, false))
                    setGroupByColumns([])
                    clearFilters()
                  }}
                  title="Clear all grouping and filters"
                >
                  Clear all
                </button>
              )}
            </div>
          )}
        </div>

        {/* Grid Table Container with Scrolling */}
        <div
          className="grid-table-container"
          ref={tableContainerRef}
          onScroll={handleTableScroll}
          style={{
            // autoHeight: rows area shrinks to content (no dead space) and
            // scrolls once it exceeds maxBodyHeight. Default: fill parent.
            flex: autoHeight ? "0 1 auto" : 1,
            ...(autoHeight ? { maxHeight: maxBodyHeight } : {}),
            minHeight: 0,
            overflowY: "auto",
            overflowX: "auto",
          }}
        >
          {/* Render the table at its effective width (see effectiveTotalWidth) */}
          {(() => {
            const visibleCols = displayColumns.filter((col) => col.visible !== false)
            return (
              <table
                className="grid-table fixed-layout"
                style={{
                  width: effectiveTotalWidth,
                  minWidth: effectiveTotalWidth,
                  tableLayout: "fixed",
                  // Nothing to show: the table fills the frame, and its one row — the
                  // empty state — takes the height the header leaves, the message in
                  // the middle. Otherwise the message sat in a band at the top with
                  // the rest of the frame blank beneath it. (A frame of auto height
                  // resolves the percentage to auto, and nothing changes.)
                  ...(paginatedData.length === 0 ? { height: "100%" } : {}),
                }}
              >
                {/* Colgroup to define column widths for consistent alignment */}
                <colgroup>
                  {showCheckboxes && <col style={{ width: 50 }} />}
                  {visibleCols.map((col) => (
                    <col
                      key={col.field}
                      style={{ width: columnWidths[col.field] }}
                    />
                  ))}
                </colgroup>
            <GridHeader
              columns={displayColumns}
              chosenColumns={columns}
              groupedFields={groupByColumns.map((col) => col.field)}
              onGroupBy={handleGroupBy}
              onColumnResize={handleColumnResize}
              sortConfig={sortConfig}
              filterConfig={filterConfig}
              onSort={handleSort}
              onFilter={handleFilter}
              onColumnVisibilityChange={handleColumnVisibilityChange}
              setSortConfig={setSortConfig}
              setColumns={setColumns}
              showColumnChooser={columnChooser}
              showCheckboxes={showCheckboxes}
              isAllSelected={isAllSelected}
              isIndeterminate={isIndeterminate}
              onSelectAll={handleSelectAll}
              headerSearch={headerSearch}
              headerSearchConfig={headerSearchConfig}
              onHeaderSearch={handleHeaderSearch}
              isSearching={isSearching}
              collapsibleGroups={collapsibleGroups}
              collapsedGroups={collapsedGroups}
              onToggleGroupCollapsed={toggleGroupCollapsed}
              collapsibleSubGroups={collapsibleSubGroups}
              collapsedSubGroups={collapsedSubGroups}
              onToggleSubGroupCollapsed={toggleSubGroupCollapsed}
              pinnedLeftOffsets={pinnedLeftOffsets}
              activeFilterDropdown={activeFilterDropdown}
              setActiveFilterDropdown={setActiveFilterDropdown}
              filterDropdownPosition={filterDropdownPosition}
              setFilterDropdownPosition={setFilterDropdownPosition}
              columnAggregates={columnAggregates}
              onAggregateChange={handleAggregateChange}
              gridId={gridId}
            />
            <GridBody
              data={paginatedData}
              columns={displayColumns}
              editable={editable}
              onRowUpdate={onRowUpdate}
              showColumnChooser={columnChooser}
              ActionButtons={ActionButtons}
              showCheckboxes={showCheckboxes}
              selectedRows={selectedRows}
              onRowSelection={onRowSelection}
              getRowId={getRowId}
              onEditAction={onEditAction}
              onDeleteAction={onDeleteAction}
              onViewAction={onViewAction}
              onSendInviteAction={onSendInviteAction}
              headerSearchConfig={headerSearchConfig}
              defaultGroupsExpanded={defaultGroupsExpanded}
              customContextMenuItems={customContextMenuItems}
              hideDefaultContextMenuItems={hideDefaultContextMenuItems}
              onRowDoubleClick={onRowDoubleClick}
              onRowClick={onRowClick}
              getRowClassName={getRowClassName}
              pinnedLeftOffsets={pinnedLeftOffsets}
              emptyMessage={emptyMessage}
              emptyIcon={emptyIcon}
              isFiltered={isFiltered || hostFiltered}
              onClearFilters={isFiltered || (hostFiltered && filterBar) ? clearEverything : undefined}
              isLoading={isSearching}
              visibleWidth={availableWidth}
            />
              </table>
            )
          })()}
          {/* IntersectionObserver sentinel for infinite-scroll auto-fetch.
              Sits at the bottom of the scrollable table container. Height 1px
              so it doesn't add visible space. Only rendered when infinite
              scroll is enabled. */}
          {infiniteScroll && hasMoreData && (
            <div
              ref={loadMoreSentinelRef}
              aria-hidden="true"
              style={{ height: 1, width: "100%" }}
            />
          )}

          {/* The infinite-scroll loading hint lives INSIDE the scroll container,
              immediately after the table, so the totals/footer bar stays pinned
              at the bottom of the grid wrapper instead of jumping every time
              the next page request fires. */}
          {infiniteScroll && loadingMore && (
            // Just the bar: text took ~40px of layout, so every page boundary
            // announced itself and pushed the rows around. With the earlier
            // prefetch above, the next page is usually already in place; when it
            // isn't, this is a quiet hint rather than an interruption.
            <div className="infinite-scroll-loader">
              <div className="infinite-scroll-loader-bar"></div>
            </div>
          )}

        </div>

        {/* Fixed Footer Section - Aggregation + Records Info */}
        <div className="grid-fixed-footer" ref={fixedFooterRef}>
          {/* Footer Aggregation Row: only once a column shown has a total. */}
          {hasTotals && (
            <div
              className="grid-footer-aggregation-wrapper"
              ref={footerScrollRef}
              onScroll={handleFooterScroll}
            >
              {/* Match the main grid's effective widths so columns stay aligned */}
              <table
                className="grid-footer-table"
                style={{
                  // Mirror the main table's width strategy exactly so
                  // footer/aggregate cells stay aligned with their columns
                  // (the wrapper is synced via scrollLeft).
                  width: effectiveTotalWidth,
                  minWidth: effectiveTotalWidth,
                  tableLayout: "fixed",
                }}
              >
                {/* Match the exact colgroup structure of the main grid table */}
                <colgroup>
                  {showCheckboxes && <col style={{ width: 50 }} />}
                  {displayColumns
                    .filter((col) => col.visible !== false)
                    .map((col) => (
                      <col
                        key={`footer-col-${col.field}`}
                        style={{ width: columnWidths[col.field] }}
                      />
                    ))}
                </colgroup>
                <GridFooter
                  columns={displayColumns}
                  // Exclude the injected group-header/subtotal/grand-total
                  // pseudo-rows so footer aggregates (esp. count) only see
                  // real data rows and never count the totals band itself.
                  data={(serverSide ? data : paginatedData).filter(
                    (r: any) =>
                      !r?.__isGroupHeader &&
                      !r?.__isGroupFooter &&
                      !r?.__isGrandTotal
                  )}
                  showCheckboxes={showCheckboxes}
                  columnAggregates={columnAggregates}
                  onAggregateChange={handleAggregateChange}
                />
              </table>
            </div>
          )}

          {/* Records Info Bar - Shows below footer aggregation for both pagination and infinite scroll */}
          {(pagination || infiniteScroll) && (
            <div className="grid-records-info-bar">
              <div className="records-info-left">
                {footerStats && footerStats.length > 0 ? (
                  <div className="footer-stats-inline">
                    {footerStats.map((stat, i) => (
                      <div key={i} className="footer-stat-item">
                        <span className="footer-stat-label">{stat.label}</span>
                        <span className="footer-stat-value">{stat.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="records-info-text">{countText}</span>
                )}
              </div>
              {!infiniteScroll && (
                <div className="records-info-center">
                  <div className="page-navigation">
                    <button
                      type="button"
                      className="page-nav-btn"
                      onClick={() => goToPage(1)}
                      disabled={effectiveCurrentPage === 1}
                      title="First page"
                      aria-label="First page"
                    >
                      <ChevronsLeft {...CONTROL_ICON} />
                    </button>
                    <button
                      type="button"
                      className="page-nav-btn"
                      onClick={() => goToPage(effectiveCurrentPage - 1)}
                      disabled={effectiveCurrentPage === 1}
                      title="Previous page"
                      aria-label="Previous page"
                    >
                      <ChevronLeft {...CONTROL_ICON} />
                    </button>
                    <span className="page-info">
                      Page {gridFormat().number(effectiveCurrentPage)} of {gridFormat().number(totalPages || 1)}
                    </span>
                    <button
                      type="button"
                      className="page-nav-btn"
                      onClick={() => goToPage(effectiveCurrentPage + 1)}
                      disabled={effectiveCurrentPage >= totalPages}
                      title="Next page"
                      aria-label="Next page"
                    >
                      <ChevronRight {...CONTROL_ICON} />
                    </button>
                    <button
                      type="button"
                      className="page-nav-btn"
                      onClick={() => goToPage(totalPages)}
                      disabled={effectiveCurrentPage >= totalPages}
                      title="Last page"
                      aria-label="Last page"
                    >
                      <ChevronsRight {...CONTROL_ICON} />
                    </button>
                  </div>
                </div>
              )}
              <div className="records-info-right">
                {footerStats && footerStats.length > 0 && (
                  <span className="records-info-text">{countText}</span>
                )}
                {!infiniteScroll && (
                  <label className="rows-per-page-label">
                    Rows per page
                    <select
                      className="rows-per-page-select"
                      value={currentPageSize}
                      onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {showColumnChooser && (
        <ColumnChooser
          columns={columns}
          onColumnVisibilityChange={handleColumnVisibilityChange}
          onClose={() => setShowColumnChooser(false)}
        />
      )}
    </div>
  )
}
