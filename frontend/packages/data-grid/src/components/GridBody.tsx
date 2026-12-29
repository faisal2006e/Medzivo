import React, { useState, useEffect, useMemo, useRef } from "react"
import { ChevronRight, Eye, Mail, MoreHorizontal, Pencil, Trash2 } from "lucide-react"
import type { Column, HeaderSearchConfig } from "../types/grid"
import { gridFormat } from "../adapters/format"
import { tryGetGridAdapters } from "../adapters/GridAdapterProvider"
import { gridText } from "../i18n/gridText"
import { isFingerMenu, onlyFingers, watchLongPress } from "../interaction/longPress"
import { hasRowActions, menuColumn, onlyOpensRow } from "./rowMenu"
import { GridMenu, GridMenuDivider, GridMenuItem, hangFrom, MENU_ICON } from "./GridMenu"

// Custom context menu item interface
export interface CustomContextMenuItem {
  label: string | ((row: any) => string)
  icon?: React.ReactNode | ((row: any) => React.ReactNode)
  onClick: (row: any) => void
  /** Leaves the entry out for a row it makes no sense on. Keep at least one entry for every row. */
  hidden?: (row: any) => boolean
  color?: string
  hoverBgColor?: string
  dividerBefore?: boolean
  shortcut?: string // e.g. "Ctrl + G" - displayed right-aligned in menu
  subMenu?: CustomContextMenuItem[]
}

interface GridBodyProps {
  data: any[]
  columns: Column[]
  editable?: boolean
  onRowUpdate?: (updatedRow: any) => void
  showColumnChooser?: boolean
  ActionButtons?: React.ComponentType<{ row: any }>
  showCheckboxes?: boolean
  selectedRows?: Set<string>
  onRowSelection?: (rowId: string) => void
  getRowId?: (row: any) => string
  onEditAction?: (row: any) => void
  onDeleteAction?: (row: any) => void
  onViewAction?: (row: any) => void;
  onSendInviteAction?: (row: any, showToastCallback: (msg: string, type: "success" | "error" | "info") => void) => void;
  // Header search config for text highlighting
  headerSearchConfig?: HeaderSearchConfig;
  // Whether groups should be expanded by default
  defaultGroupsExpanded?: boolean;
  // Custom context menu items
  customContextMenuItems?: CustomContextMenuItem[];
  // Hide default context menu items (view, edit, delete)
  hideDefaultContextMenuItems?: boolean;
  // Optional: called when a row is double-clicked (e.g. drill-down). When set, double-click calls this instead of edit.
  onRowDoubleClick?: (row: any) => void;
  // Optional: called when a data row is clicked (single click)
  onRowClick?: (row: any) => void;
  // Optional: returns a CSS class name for the row based on row data (e.g. for greying out inactive rows)
  getRowClassName?: (row: any) => string;
  /** Sticky inline-start offset (px) per field for the frozen pinned-left run.
   *  Computed in Grid.tsx, which knows the checkbox column width and the
   *  actually-rendered (possibly scaled) column widths. */
  pinnedLeftOffsets?: Record<string, number>;
  /** The host's empty-state message (H-5). */
  emptyMessage?: string;
  /** The host's empty-state icon (H-5). None is drawn without one. */
  emptyIcon?: React.ReactNode;
  /** The scroll frame's visible width (px): the empty state is centred in it, not across columns scrolled out of view. */
  visibleWidth?: number;
  /** A column search or filter is on: an empty table then means "no match", not "nothing yet". */
  isFiltered?: boolean;
  /** Offered beside "nothing matches". */
  onClearFilters?: () => void;
  /** Rows are on their way: an empty table says so instead of claiming there are none. */
  isLoading?: boolean;
}

/**
 * What a click can be meant for inside a row. A click on one of these belongs
 * to it — a link or a button a cell renderer returned, say — and neither
 * selects nor opens the row.
 */
const INTERACTIVE =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [contenteditable="true"]'

const isInteractiveTarget = (e: React.MouseEvent<HTMLElement>): boolean => {
  const hit = (e.target as Element | null)?.closest?.(INTERACTIVE)
  return !!hit && hit !== e.currentTarget && e.currentTarget.contains(hit)
}

const ROW_MENU_ICON = { ...MENU_ICON, size: 16 } as const

const isPseudoRow = (row: any): boolean =>
  !row || row.__isGroupHeader || row.__isGroupFooter || row.__isGrandTotal

/** Numbers stand at the end of the cell, under a heading that does too. */
const alignClass = (column: Column): string =>
  column.dataType === "number" ? " is-number" : column.dataType === "actions" ? " is-actions" : ""

const resolve = <T,>(value: T | ((row: any) => T), row: any): T =>
  typeof value === "function" ? (value as (row: any) => T)(row) : value

/** A row-menu entry with entries of its own: opens on hover, on a click and with the arrow keys. */
const SubMenuItem: React.FC<{
  item: CustomContextMenuItem
  row: any
  onDone: () => void
}> = ({ item, row, onDone }) => {
  const [open, setOpen] = useState(false)
  const parentRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  return (
    <div
      className="custom-submenu-container"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={(e) => {
        const inList = listRef.current?.contains(e.target as Node)
        if (e.key === "ArrowRight" && !inList) {
          e.stopPropagation()
          setOpen(true)
          requestAnimationFrame(() =>
            listRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
          )
        } else if (e.key === "ArrowLeft" && inList) {
          e.stopPropagation()
          parentRef.current?.focus()
          setOpen(false)
        }
      }}
    >
      <button
        ref={parentRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={-1}
        className="grid-menu-item"
        style={
          item.color || item.hoverBgColor
            ? ({ color: item.color, "--dg-item-hover": item.hoverBgColor } as React.CSSProperties)
            : undefined
        }
        onClick={() => setOpen(true)}
      >
        {item.icon && <span className="grid-menu-icon">{resolve(item.icon, row)}</span>}
        <span className="grid-menu-text">{resolve(item.label, row)}</span>
        <span className="grid-menu-hint">
          <ChevronRight {...MENU_ICON} />
        </span>
      </button>
      <div
        ref={listRef}
        role="menu"
        aria-label={resolve(item.label, row)}
        hidden={!open}
        className="grid-menu context-menu-submenu"
      >
        {item.subMenu!.map((subItem, subIndex) => (
          <GridMenuItem
            key={`sub-menu-${subIndex}`}
            icon={subItem.icon ? resolve(subItem.icon, row) : undefined}
            color={subItem.color}
            hoverColor={subItem.hoverBgColor}
            onSelect={() => {
              subItem.onClick(row)
              onDone()
            }}
          >
            {resolve(subItem.label, row)}
          </GridMenuItem>
        ))}
      </div>
    </div>
  )
}

/** The open row menu: the row it acts on, and where it stands. */
interface RowMenuState {
  row: any
  /** Which opening this is: another one is another menu, and takes the focus afresh. */
  opening: number
  x: number
  y: number
  yAbove?: number
  /** The first entry takes the focus. */
  fromKeyboard: boolean
  /** Opened by a finger: the tap that closes it must not open the record under it. */
  byTouch: boolean
}

export const GridBody: React.FC<GridBodyProps> = ({
  data,
  columns,
  editable,
  onRowUpdate,
  showColumnChooser,
  ActionButtons,
  showCheckboxes = false,
  selectedRows = new Set(),
  onRowSelection,
  getRowId = (row) =>
    row.itemStoreID || row.id || row.itemID || row.userId || row.userID,
  onEditAction,
  onDeleteAction,
  onViewAction,
  onSendInviteAction,
  headerSearchConfig = {},
  defaultGroupsExpanded = false,
  customContextMenuItems = [],
  hideDefaultContextMenuItems = false,
  onRowDoubleClick,
  onRowClick,
  getRowClassName,
  pinnedLeftOffsets,
  emptyMessage,
  emptyIcon,
  visibleWidth,
  isFiltered = false,
  onClearFilters,
  isLoading = false,
}) => {
  // All hooks must be at the top level, before any early returns
  // Index of the last checkbox clicked without shift — the anchor a subsequent
  // shift-click extends the selection from.
  const selectionAnchorRef = useRef<number | null>(null)
  // Set when a shift-click handled the selection itself, so the onChange React
  // raises from that same click is ignored instead of re-toggling the row.
  const shiftRangeHandledRef = useRef(false)
  const [editingCell, setEditingCell] = useState<{
    rowIndex: number
    field: string
  } | null>(null)
  const [editValue, setEditValue] = useState<string>("")

  // Initialize expanded groups based on defaultGroupsExpanded prop
  // If defaultGroupsExpanded is true, collect all group keys from data
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    if (defaultGroupsExpanded) {
      const groupKeys = data
        .filter((row) => row.__isGroupHeader)
        .map((row) => row.__groupKey as string)
      return new Set(groupKeys)
    }
    return new Set()
  })

  // When defaultGroupsExpanded is true and data arrives async (server-side load),
  // mark any newly-seen group keys as expanded. We don't collapse user-toggled
  // groups: we only ADD missing keys, never remove existing ones.
  useEffect(() => {
    if (!defaultGroupsExpanded) return
    const groupKeys = data
      .filter((row) => row.__isGroupHeader)
      .map((row) => row.__groupKey as string)
      .filter((k) => typeof k === "string" && k.length > 0)
    if (groupKeys.length === 0) return
    setExpandedGroups((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const k of groupKeys) {
        if (!next.has(k)) { next.add(k); changed = true }
      }
      return changed ? next : prev
    })
  }, [data, defaultGroupsExpanded])

  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null)
  const openingsRef = useRef(0)
  const openRowMenu = (menu: Omit<RowMenuState, "opening">) => {
    openingsRef.current += 1
    setRowMenu({ ...menu, opening: openingsRef.current })
  }
  const closeRowMenu = () => setRowMenu(null)
  const rowMenuOpen = rowMenu !== null
  // The click that opened the menu goes on to the document, where the next one
  // closes it.
  const openingClickRef = useRef<Event | null>(null)

  // The one row the Tab key stops at; the arrows move on from it.
  const [tabStopRow, setTabStopRow] = useState(0)

  // Close the row context menu on an outside click, on any right-click, or on
  // Escape.
  //
  // The right-click case is why this isn't just a "click" listener: a second
  // right-click elsewhere used to leave the previous menu on screen (often
  // underneath the browser's own menu). It's registered in the CAPTURE phase so
  // it runs before the row's own onContextMenu — right-clicking another row
  // closes this menu first, then that row reopens it at the new position.
  useEffect(() => {
    if (!rowMenuOpen) return

    const close = () => setRowMenu(null)
    const closeOnClick = (e: MouseEvent) => {
      if (e !== openingClickRef.current) close()
    }
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
    }

    document.addEventListener("click", closeOnClick)
    document.addEventListener("contextmenu", close, true)
    document.addEventListener("keydown", closeOnEscape)
    return () => {
      document.removeEventListener("click", closeOnClick)
      document.removeEventListener("contextmenu", close, true)
      document.removeEventListener("keydown", closeOnEscape)
    }
  }, [rowMenuOpen])

  // The group each row stands under (undefined above the first group): a row
  // of a collapsed group is not drawn.
  const groupOfRow = useMemo(() => {
    let current: string | undefined
    return (data ?? []).map((row) => {
      if (row?.__isGroupHeader) current = row.__groupKey
      return current
    })
  }, [data])

  // Nothing to show in the menu means no menu: items appear only when (a) the
  // default items are enabled AND the corresponding action prop is wired, or
  // (b) the host page provides customContextMenuItems.
  const hasCustomItems = Array.isArray(customContextMenuItems) && customContextMenuItems.length > 0
  const rowActions = {
    hideDefaultContextMenuItems,
    onViewAction,
    onEditAction,
    onDeleteAction,
    onSendInviteAction,
    customContextMenuItems,
  }
  const hasRowMenu = hasRowActions(rowActions)
  const menuButtonClass = onlyOpensRow(rowActions) ? " has-menu-button only-opens" : " has-menu-button"

  const handleRowContextMenu = (e: React.MouseEvent, row: any) => {
    // Don't show context menu for group headers
    if (row.__isGroupHeader) return
    if (!hasRowMenu) return

    e.preventDefault()
    e.stopPropagation()

    // The row a menu acts on is the selected row — the same highlight a click
    // gives, so there is never doubt which record "Delete" means. Not under a
    // finger: there a tap may open the record, and a long press that did so too
    // would leave the page before its menu could be used.
    const byTouch = isFingerMenu(e.nativeEvent)
    if (!byTouch) onRowClick?.(row)

    openRowMenu({
      row,
      x: e.clientX,
      y: e.clientY,
      fromKeyboard: !byTouch && e.button !== 2,
      byTouch,
    })
  }

  // The same menu, from the button in the row. It neither selects nor opens the
  // row; the row keeps its highlight while its menu is open.
  const handleRowMenuButton = (e: React.MouseEvent<HTMLButtonElement>, row: any) => {
    // A second click closes it, like any click outside the menu.
    if (isMenuRow(row)) return
    openingClickRef.current = e.nativeEvent
    openRowMenu({
      row,
      ...hangFrom(e.currentTarget),
      // A click made with Enter or the space bar counts no presses.
      fromKeyboard: e.detail === 0,
      byTouch: isFingerMenu(e.nativeEvent) || onlyFingers(),
    })
  }

  // And under a finger that rests on the row. In a box one types in, that is how
  // a phone selects and pastes text.
  const handleRowPointerDown = (e: React.PointerEvent, row: any) => {
    if ((e.target as Element).closest("input:not([type=checkbox]), textarea, select")) return
    watchLongPress(e.nativeEvent, (x, y) =>
      openRowMenu({ row, x, y, fromKeyboard: false, byTouch: true }),
    )
  }

  /** The row whose menu is open, also after a refresh has replaced the rows. */
  const isMenuRow = (row: any): boolean => {
    if (!rowMenu) return false
    if (rowMenu.row === row) return true
    const id = getRowId(row)
    return id != null && id === getRowId(rowMenu.row)
  }

  const handleContextMenuEdit = () => {
    if (rowMenu && onEditAction) {
      onEditAction(rowMenu.row)
    }
    closeRowMenu()
  }

  const handleContextMenuDelete = () => {
    if (rowMenu && onDeleteAction) {
      onDeleteAction(rowMenu.row)
    }
    closeRowMenu()
  }

  const handleContextMenuView = () => {
    if (rowMenu && onViewAction) {
      onViewAction(rowMenu.row);
    }
    closeRowMenu()
  };

  const handleContextMenuSendInvite = () => {
    if (rowMenu && onSendInviteAction) {
      onSendInviteAction(rowMenu.row, (msg, type) => {
        // H-4: the host's toast. (This used to call a `window.showUserToast`
        // global that no host defines, so the callback threw.)
        tryGetGridAdapters()?.toast?.show(msg, type);
      });
    }
    closeRowMenu()
  };

  // If no data, show empty state in tbody
  if (!data || data.length === 0) {
    const visibleColumns = columns.filter((col) => col.visible !== false)
    const totalColumns =
      visibleColumns.length +
      (showColumnChooser ? 1 : 0) +
      (showCheckboxes ? 1 : 0)
    const i18n = tryGetGridAdapters()?.i18n
    const message = isLoading
      ? gridText(i18n, "grid.load.loading", "Loading…")
      : isFiltered
        ? gridText(i18n, "grid.load.noMatches", "Nothing matches these filters.")
        : emptyMessage || gridText(i18n, "grid.load.empty", "No records")

    return (
      <tbody>
        <tr className="grid-empty-row">
          <td colSpan={totalColumns}>
            <div
              className="grid-empty-state-content"
              // Held in the visible part of a table wider than its frame, so the
              // message is never cut off at the right-hand edge.
              style={
                visibleWidth && visibleWidth > 40
                  ? { position: "sticky", insetInlineStart: 20, width: visibleWidth - 40 }
                  : undefined
              }
            >
              {emptyIcon && !isLoading && !isFiltered && (
                <div className="dg-empty-icon">{emptyIcon}</div>
              )}
              <p className="grid-empty-message">{message}</p>
              {isFiltered && !isLoading && onClearFilters && (
                <button type="button" className="grid-clear-filters" onClick={onClearFilters}>
                  {gridText(i18n, "grid.load.clearFilters", "Clear filters")}
                </button>
              )}
            </div>
          </td>
        </tr>
      </tbody>
    )
  }

  const handleCellDoubleClick = (
    rowId: any,
    field: string,
    currentValue: any
  ) => {
    if (!editable) return
    // Rows without an `id` field would store rowId=undefined, and the
    // per-row "is editing" check (editingCell.rowIndex === row.id) then
    // matches EVERY row — each blur fires onRowUpdate per row.
    if (rowId == null) return

    // Don't allow editing of action columns
    const column = columns.find((col) => col.field === field)
    if (column?.dataType === "actions") return

    setEditingCell({ rowIndex: rowId, field })
    setEditValue(currentValue?.toString() || "")
  }

  const handleCellSave = (row: any) => {
    if (!editingCell || !onRowUpdate) return

    const updatedRow = {
      ...row,
      [editingCell.field]: editValue,
    }

    onRowUpdate(updatedRow)
    setEditingCell(null)
    setEditValue("")
  }

  const handleCellCancel = () => {
    setEditingCell(null)
    setEditValue("")
  }

  const handleKeyDown = (e: React.KeyboardEvent, row: any) => {
    if (e.key === "Enter") {
      handleCellSave(row)
    } else if (e.key === "Escape") {
      handleCellCancel()
    }
  }

  // What Enter does on a row: the same thing a double-click does, or else the
  // menu's "View details", or else what a click does.
  const openRow = onRowDoubleClick ?? onViewAction ?? onRowClick
  const rowsTakeFocus = Boolean(openRow || onRowClick || hasRowMenu)

  const handleRowKeyDown = (e: React.KeyboardEvent<HTMLTableRowElement>, row: any) => {
    // A key pressed in a control inside the row is that control's.
    if (e.target !== e.currentTarget) return
    if (e.key === "Enter" && openRow) {
      e.preventDefault()
      openRow(row)
      return
    }
    if (e.key === " " && onRowClick) {
      e.preventDefault()
      onRowClick(row)
      return
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    e.preventDefault()
    let next: Element | null = e.currentTarget
    do {
      next = e.key === "ArrowDown" ? next.nextElementSibling : next.previousElementSibling
    } while (next && !next.hasAttribute("tabindex"))
    ;(next as HTMLElement | null)?.focus()
  }

  const toggleGroupExpansion = (groupKey: string) => {
    setExpandedGroups((prev) => {
      const newSet = new Set(prev)
      if (newSet.has(groupKey)) {
        newSet.delete(groupKey)
      } else {
        newSet.add(groupKey)
      }
      return newSet
    })
  }

  // Helper function to highlight search text in a string
  const highlightSearchText = (text: string, searchTerm: string): React.ReactNode => {
    if (!searchTerm || !text) return text

    const lowerText = text.toLowerCase()
    const lowerSearch = searchTerm.toLowerCase().trim()

    if (!lowerSearch || !lowerText.includes(lowerSearch)) return text

    const parts: React.ReactNode[] = []
    let lastIndex = 0
    let index = lowerText.indexOf(lowerSearch)

    while (index !== -1) {
      // Add text before match
      if (index > lastIndex) {
        parts.push(text.substring(lastIndex, index))
      }
      // Add highlighted match
      parts.push(
        <mark key={`highlight-${index}`}>
          {text.substring(index, index + lowerSearch.length)}
        </mark>
      )
      lastIndex = index + lowerSearch.length
      index = lowerText.indexOf(lowerSearch, lastIndex)
    }

    // Add remaining text
    if (lastIndex < text.length) {
      parts.push(text.substring(lastIndex))
    }

    return <>{parts}</>
  }

  const isEditing = (row: any, column: Column): boolean =>
    editingCell?.rowIndex === row.id && editingCell?.field === column.field

  const renderCell = (row: any, column: Column) => {
    // Handle group header rows
    if (row.__isGroupHeader) {
      return null // Group headers are handled separately
    }

    // Handle action buttons
    if (column.dataType === "actions" && ActionButtons) {
      return <ActionButtons row={row} />
    }

    const value = row[column.field]

    if (isEditing(row, column)) {
      return (
        <input
          type={column.dataType === "number" ? "number" : "text"}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={() => handleCellSave(row)}
          onKeyDown={(e) => handleKeyDown(e, row)}
          autoFocus
          aria-label={column.headerName}
          className="cell-editor"
        />
      )
    }

    // Get search term for this column if any
    const searchTerm = headerSearchConfig[column.field] || ""

    // Handle different data types for display
    let displayValue: React.ReactNode = value

    if (column.cellRenderer) {
      displayValue = column.cellRenderer(value,row)
    } else {
      // Handle different data types
      if (column.dataType === "boolean") {
        // Plain words: a red cross made an ordinary "No" look like a fault.
        displayValue = value === 1 || value === true || value === "true" ? "Yes" : "No"
      } else if (column.dataType === "date" && value) {
        // The host's formats (the clinic's), not the browser's locale.
        displayValue = gridFormat().date(value)
      } else if (column.dataType === "datetime" && value) {
        displayValue = gridFormat().dateTime(value)
      } else if (column.dataType === "time" && value) {
        displayValue = gridFormat().time(value)
      } else if (column.dataType === "number" && typeof value === "number") {
        displayValue = gridFormat().number(value)
      } else if (column.dataType === "email" && value) {
        const emailText = value.toString()
        displayValue = (
          <a className="cell-link" href={`mailto:${value}`}>
            {searchTerm ? highlightSearchText(emailText, searchTerm) : emailText}
          </a>
        )
      } else if (column.dataType === "url" && value) {
        const urlText = value.toString()
        displayValue = (
          <a
            className="cell-link"
            href={value.startsWith("http") ? value : `https://${value}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {searchTerm ? highlightSearchText(urlText, searchTerm) : urlText}
          </a>
        )
      } else {
        const textValue = value?.toString() || ""
        // Apply search highlighting for text values
        displayValue = searchTerm ? highlightSearchText(textValue, searchTerm) : textValue
      }
    }

    // A long text ends in an ellipsis where the column is really full (CSS);
    // the title holds all of it.
    const title =
      typeof value === "string"
        ? value
        : typeof displayValue === "string" && displayValue.length > 20
          ? displayValue
          : undefined

    return (
      <span
        className={`cell-content${
          editable && column.editable !== false && column.dataType !== "actions"
            ? " editable"
            : ""
        }`}
        onDoubleClick={() => {
          // A row-level double-click is handled on the <tr>, so it also works
          // on a cell's padding and on empty cells; here it only edits.
          if (onRowDoubleClick && !row.__isGroupHeader) return
          handleCellDoubleClick(row.id, column.field, value)
        }}
        title={title}
      >
        {displayValue}
      </span>
    )
  }

  const visibleColumns = columns.filter((column) => column.visible !== false)

  // The column whose cells carry the row's "More" button. Pinned columns come
  // first, so it stays in view with them.
  const menuField = hasRowMenu ? menuColumn(visibleColumns) : undefined

  // The value cells of a subtotal or grand-total row.
  const renderTotalCell = (keyPrefix: string, row: any, col: Column, ci: number) => {
    const totals = (row.__totals || {}) as Record<string, number>
    if (!Object.prototype.hasOwnProperty.call(totals, col.field)) {
      return <td key={`${keyPrefix}-${col.field}-${ci}`} className="grid-cell" />
    }
    const value = totals[col.field]
    const display = col.cellRenderer ? col.cellRenderer(value, row) : value
    return (
      <td key={`${keyPrefix}-${col.field}-${ci}`} className="grid-cell is-number">
        {display as React.ReactNode}
      </td>
    )
  }

  // Which rows are drawn: a row of a collapsed group is not.
  const isDrawn = (row: any, index: number): boolean => {
    if (isPseudoRow(row)) return true
    const group = groupOfRow[index]
    return !group || expandedGroups.has(group)
  }
  const isTabStop = (index: number): boolean =>
    index < data.length && !isPseudoRow(data[index]) && isDrawn(data[index], index)
  const tabStop = isTabStop(tabStopRow)
    ? tabStopRow
    : data.findIndex((_, index) => isTabStop(index))

  return (
    <>
      <tbody>
        {data.map((row, dataIndex) => {
          // Handle group headers
          if (row.__isGroupHeader) {
            const groupColumns = row.__groupColumns || []
            const groupKey = row.__groupKey || "Unknown Group"
            const groupCount = row.__groupCount || 0
            const isExpanded = expandedGroups.has(groupKey)

            return (
              <tr
                key={`group-${groupKey}-${dataIndex}`}
                className="grid-group-header-row"
              >
                <td
                  colSpan={
                    visibleColumns.length +
                    (showColumnChooser ? 1 : 0) +
                    (showCheckboxes ? 1 : 0)
                  }
                  className="grid-group-header-cell"
                >
                  <button
                    type="button"
                    className="group-header-content"
                    aria-expanded={isExpanded}
                    onClick={() => toggleGroupExpansion(groupKey)}
                  >
                    <span className="group-header-icon">
                      <ChevronRight {...MENU_ICON} />
                    </span>
                    <span className="group-header-text">
                      {groupColumns.map((col) => col.headerName).join(", ")}:{" "}
                      {row.__groupLabel ?? groupKey} ({groupCount})
                    </span>
                  </button>
                </td>
              </tr>
            )
          }

          // ----- Group footer (subtotal) row -----
          // Opt-in via Grid's `summaryFields` prop. Renders directly
          // below its group with a "{Group} total" label and
          // the summed values in their matching columns. Shown even
          // when the group is COLLAPSED so the user always sees the
          // store total (matches desktop pivot-grid behaviour).
          if (row.__isGroupFooter) {
            const groupKey = row.__groupKey || ""
            // Group label cell spans the leading group-by columns,
            // then each summary field renders in its own column slot.
            const groupColumns = row.__groupColumns || []
            return (
              <tr
                key={`group-footer-${groupKey}-${dataIndex}`}
                className="grid-group-footer-row"
              >
                {showCheckboxes && <td className="grid-cell grid-check-cell" />}
                {visibleColumns.map((col, ci) => {
                  const isGroupCol = groupColumns.some((g) => g.field === col.field)
                  // Label goes in the first column (or the first group-by column)
                  if (ci === 0 || isGroupCol) {
                    return (
                      <td key={`gf-${col.field}-${ci}`} className="grid-cell">
                        {ci === 0 ? `${row.__groupLabel ?? groupKey} total` : ""}
                      </td>
                    )
                  }
                  return renderTotalCell("gf", row, col, ci)
                })}
                {showColumnChooser && <td />}
              </tr>
            )
          }

          // ----- Grand total row (always at the bottom) -----
          if (row.__isGrandTotal) {
            return (
              <tr
                key={`grand-total-${dataIndex}`}
                className="grid-grand-total-row"
              >
                {showCheckboxes && <td className="grid-cell grid-check-cell" />}
                {visibleColumns.map((col, ci) =>
                  ci === 0 ? (
                    <td key={`gt-${col.field}-${ci}`} className="grid-cell">
                      Grand total
                    </td>
                  ) : (
                    renderTotalCell("gt", row, col, ci)
                  )
                )}
                {showColumnChooser && <td />}
              </tr>
            )
          }

          // Skip rendering regular rows if their group is collapsed.
          if (!isDrawn(row, dataIndex)) {
            return null
          }

          // Use itemStoreID directly for selection - no frontend ID generation
          const itemStoreID = getRowId(row) || `fallback-${dataIndex}`
          const rowId = getRowId(row)
          const menuIsOpen = isMenuRow(row)

          return (
            <tr
              key={`row-${itemStoreID}-${dataIndex}`}
              className={`grid-row${hasRowMenu ? " has-row-menu" : ""}${
                menuIsOpen ? " is-menu-open" : ""
              } ${getRowClassName?.(row) ?? ""}`}
              tabIndex={rowsTakeFocus ? (dataIndex === tabStop ? 0 : -1) : undefined}
              onFocus={rowsTakeFocus ? () => setTabStopRow(dataIndex) : undefined}
              onKeyDown={rowsTakeFocus ? (e) => handleRowKeyDown(e, row) : undefined}
              onContextMenu={(e) => handleRowContextMenu(e, row)}
              onPointerDown={hasRowMenu ? (e) => handleRowPointerDown(e, row) : undefined}
              onDoubleClick={(e) => {
                if (!onRowDoubleClick || row.__isGroupHeader) return
                if (isInteractiveTarget(e)) return
                // The double-click also selected a word; that selection is noise.
                window.getSelection()?.removeAllRanges()
                onRowDoubleClick(row)
              }}
              onClick={(e) => {
                if (!onRowClick || row.__isGroupHeader) return
                // Prevent slide-over from opening when user interacts with UI controls
                if (isInteractiveTarget(e)) return
                onRowClick(row)
              }}
            >
              {showCheckboxes && (
                <td className="grid-cell grid-check-cell">
                  <input
                    type="checkbox"
                    aria-label="Select row"
                    checked={selectedRows.has(rowId) || false}
                    onChange={(e) => {
                      e.stopPropagation()
                      // React implements onChange for checkboxes on top of the
                      // CLICK event, so preventDefault() in onClick does not
                      // stop it firing. Without this guard the shift-clicked
                      // row would be toggled twice — once by the range loop and
                      // once here — landing back where it started, so the range
                      // looked like it stopped one short of the row clicked.
                      if (shiftRangeHandledRef.current) {
                        shiftRangeHandledRef.current = false
                        return
                      }
                      if (onRowSelection) {
                        onRowSelection(rowId)
                      }
                      // Remember where a plain click landed so a following
                      // shift-click knows what to extend from.
                      selectionAnchorRef.current = dataIndex
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      // Shift-click extends the selection from the last row
                      // clicked to this one, the way lists behave everywhere
                      // else. Without this each click only toggled its own row.
                      const anchor = selectionAnchorRef.current
                      if (!e.shiftKey || anchor === null || anchor === dataIndex) return
                      if (!onRowSelection) return

                      // Take over from the native toggle, and flag it so the
                      // onChange that React still fires from this same click
                      // doesn't toggle this row a second time.
                      e.preventDefault()
                      shiftRangeHandledRef.current = true

                      // Every row in the range ends up in the state this click
                      // would have produced on its own.
                      const shouldSelect = !selectedRows.has(rowId)
                      const [from, to] =
                        anchor < dataIndex ? [anchor, dataIndex] : [dataIndex, anchor]

                      for (let i = from; i <= to; i++) {
                        const r = data[i]
                        // Group headers / totals rows aren't selectable.
                        if (isPseudoRow(r)) continue
                        const id = getRowId(r)
                        if (id == null) continue
                        // onRowSelection toggles, so only touch rows that
                        // aren't already in the target state.
                        if (selectedRows.has(id) !== shouldSelect) onRowSelection(id)
                      }
                      selectionAnchorRef.current = dataIndex
                    }}
                  />
                </td>
              )}
              {visibleColumns.map((column) => {
                // Offsets for the frozen run come from Grid.tsx, which knows the
                // checkbox column's width and the actually-rendered column widths.
                const pinnedOffset = pinnedLeftOffsets?.[column.field];
                const isPinned = pinnedOffset !== undefined;
                const hasMenuButton = column.field === menuField && !isEditing(row, column);
                return (
                  <td
                    key={`${itemStoreID}-${column.field}`}
                    className={`grid-cell${alignClass(column)}${
                      hasMenuButton ? menuButtonClass : ""
                    }${isPinned ? " pinned-left" : ""}`}
                    style={isPinned ? { insetInlineStart: pinnedOffset } : undefined}
                  >
                    {renderCell(row, column)}
                    {hasMenuButton && (
                      <button
                        type="button"
                        className="row-menu-button"
                        aria-label="Actions for this row"
                        aria-haspopup="menu"
                        aria-expanded={menuIsOpen}
                        title="Actions for this row"
                        // One stop per table, like the rows themselves.
                        tabIndex={dataIndex === tabStop ? 0 : -1}
                        onClick={(e) => handleRowMenuButton(e, row)}
                        // Two quick clicks are two clicks on it, not a double-click on the row.
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <MoreHorizontal {...ROW_MENU_ICON} />
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          )
        })}
      </tbody>

      {/* The row menu */}
      {rowMenu && (
        <GridMenu
          key={rowMenu.opening}
          label="Row actions"
          className="context-menu-container"
          x={rowMenu.x}
          y={rowMenu.y}
          yAbove={rowMenu.yAbove}
          focusFirst={rowMenu.fromKeyboard}
          scrim={rowMenu.byTouch}
          onClose={closeRowMenu}
        >
          {!hideDefaultContextMenuItems && onViewAction && (
            <GridMenuItem icon={<Eye {...MENU_ICON} />} onSelect={handleContextMenuView}>
              View details
            </GridMenuItem>
          )}
          {!hideDefaultContextMenuItems && onEditAction && (
            <GridMenuItem icon={<Pencil {...MENU_ICON} />} onSelect={handleContextMenuEdit}>
              Edit
            </GridMenuItem>
          )}
          {!hideDefaultContextMenuItems && onSendInviteAction && (
            <GridMenuItem icon={<Mail {...MENU_ICON} />} onSelect={handleContextMenuSendInvite}>
              Send invite
            </GridMenuItem>
          )}

          {/* Custom Context Menu Items */}
          {customContextMenuItems.map((item, index) => item.hidden?.(rowMenu.row) ? null : (
            <React.Fragment key={`custom-menu-${index}`}>
              {item.dividerBefore && <GridMenuDivider />}
              {item.subMenu ? (
                <SubMenuItem item={item} row={rowMenu.row} onDone={closeRowMenu} />
              ) : (
                <GridMenuItem
                  icon={item.icon ? resolve(item.icon, rowMenu.row) : undefined}
                  color={item.color}
                  hoverColor={item.hoverBgColor}
                  hint={item.shortcut}
                  onSelect={() => {
                    item.onClick(rowMenu.row);
                    closeRowMenu()
                  }}
                >
                  {resolve(item.label, rowMenu.row)}
                </GridMenuItem>
              )}
            </React.Fragment>
          ))}

          {/* What cannot be taken back stands last, apart from the rest. */}
          {!hideDefaultContextMenuItems && onDeleteAction && (
            <>
              {(onViewAction || onEditAction || onSendInviteAction || hasCustomItems) && <GridMenuDivider />}
              <GridMenuItem danger icon={<Trash2 {...MENU_ICON} />} onSelect={handleContextMenuDelete}>
                Delete
              </GridMenuItem>
            </>
          )}
        </GridMenu>
      )}
    </>
  )
}
