import React, { useId, useState, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Columns3,
  EllipsisVertical,
  Eye,
  EyeOff,
  Funnel,
  FunnelX,
  Layers,
  MoveHorizontal,
  Pin,
  PinOff,
  Sigma,
  X,
} from "lucide-react";
import type { Column, SortConfig, FilterConfig, HeaderSearchConfig } from "../types/grid";
import { ColumnChooserDialog } from "./ColumnChooserDialog";
import { FilterDropdown } from "./FilterDropdown";
import { AGGREGATE_CHOICES, type AggregateType } from "./GridFooter";
import { GridMenu, GridMenuDivider, GridMenuItem, hangFrom, MENU_ICON } from "./GridMenu";
import { HeaderSearchRow } from "./HeaderSearchRow";
import { getGridAdapters } from "../adapters/GridAdapterProvider";
import { STRAY_PX, isFingerMenu, watchLongPress } from "../interaction/longPress";
import { isActiveCondition } from "../request/filters";
import { safeErrorSummary } from "../i18n/gridText";
import {
  GRID_SETTINGS_RESET_EVENT,
  type GridSettingsResetDetail,
} from "../settings/gridSettingsEvents";

/*
 * G-6: every icon is a lucide component. The port rendered Font Awesome
 * classes (`fas fa-sort`, `fa-thumbtack`, …) and nothing loads Font Awesome,
 * so the sort indicator and every column-menu icon were blank boxes.
 */

/** Sort handler: a header click toggles; the column menu passes an explicit direction (`null` clears). */
type SortHandler = (field: string, preventApiCall?: boolean, direction?: "asc" | "desc" | null) => void;

const SORT_ICON = { size: 14, strokeWidth: 1.5, absoluteStrokeWidth: true } as const;

/** The unsorted icon is in the page but only seen on hover or keyboard focus (Grid.css). */
const getSortIcon = (field: string, sortConfig: SortConfig | null) => {
  if (sortConfig?.field !== field) return <ArrowUpDown {...SORT_ICON} aria-hidden="true" />;
  return sortConfig.direction === "asc" ? (
    <ArrowUp {...SORT_ICON} aria-label="Sorted ascending" />
  ) : (
    <ArrowDown {...SORT_ICON} aria-label="Sorted descending" />
  );
};

/** The resize handle is at the end of the heading: its left edge where the page reads right to left. */
const isRightToLeft = (el: Element) => getComputedStyle(el).direction === "rtl";
const isNearResizeEdge = (el: Element, clientX: number) => {
  const rect = el.getBoundingClientRect();
  return isRightToLeft(el) ? clientX - rect.left < 10 : rect.right - clientX < 10;
};

/** The heading's menu button, which neither sorts the column nor moves it. */
const isMenuButton = (target: EventTarget) =>
  (target as Element).closest?.(".header-menu-button") != null;

/** Where a column's menu is asked for. */
interface MenuPlace {
  x: number;
  y: number;
  yAbove?: number;
  /** The first entry takes the focus. */
  fromKeyboard: boolean;
}

const DraggableHeaderCell: React.FC<{
  column: Column;
  index: number;
  moveColumn: (fromIndex: number, toIndex: number) => void;
  onSort: SortHandler;
  sortConfig: SortConfig | null;
  filterConfig: FilterConfig;
  onOpenMenu: (field: string, place: MenuPlace) => void;
  isMenuOpen: boolean;
  onResize?: (field: string, width: number) => void;
  /** Inline-start offset in px when this header should be sticky-pinned to that edge. Undefined = not pinned. */
  pinnedLeftOffset?: number;
  /** rowSpan for this header cell. >1 makes the column header straddle multiple
   *  header rows — used for columns that lack a sub-group band in the 3-row layout. */
  rowSpan?: number;
}> = ({
  column,
  index,
  moveColumn,
  onSort,
  sortConfig,
  filterConfig,
  onOpenMenu,
  isMenuOpen,
  onResize,
  pinnedLeftOffset,
  rowSpan,
}) => {
  const titleId = useId();
  const [isDragging, setIsDragging] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [resizeColumn, setResizeColumn] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  // Set when a pointer reorder actually ran, so the click that follows the drop
  // doesn't also sort the column.
  const suppressClickRef = useRef(false);
  // Calls off the reorder an earlier press has armed: its menu is open instead.
  const disarmReorderRef = useRef<(() => void) | null>(null);

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    disarmReorderRef.current?.();
    const byTouch = isFingerMenu(e.nativeEvent);
    onOpenMenu(column.field, {
      x: e.clientX,
      y: e.clientY,
      fromKeyboard: !byTouch && e.button !== 2,
    });
  };

  const handleDragStart = (e: React.DragEvent) => {
    setIsDragging(true);
    e.dataTransfer.setData("text/plain", column.field);
    e.dataTransfer.setData(
      "application/column",
      JSON.stringify({
        field: column.field,
        headerName: column.headerName,
        index: index,
      }),
    );
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    setIsDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setIsOver(true);
  };

  const handleDragLeave = () => {
    setIsOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    // Stop the drop from bubbling to the grid-container's onDrop, which treats a
    // drop as a "remove column" / group-by gesture and would hide the column we
    // just reordered. A header-to-header drop is a reorder and must be terminal.
    e.stopPropagation();
    setIsOver(false);

    try {
      const columnData = e.dataTransfer.getData("application/column");
      if (columnData) {
        const draggedColumn = JSON.parse(columnData);
        if (draggedColumn.index !== index) {
          moveColumn(draggedColumn.index, index);
        }
      }
    } catch (error) {
      console.error("Error parsing column data:", safeErrorSummary(error));
    }
  };

  // Pointer-based reorder, armed by pressing anywhere on the header cell.
  // Native HTML5 drag (the th's draggable/onDragStart above) silently fails in
  // some environments — touch input, and certain sticky-table-header setups —
  // where dragstart never fires, so the column "won't move at all". Pointer
  // events always fire, so this is the reliable reorder path: once the pointer
  // moves past a small threshold we treat it as a reorder and, on release, drop
  // onto whichever header cell is under it. Below the threshold nothing happens
  // and the click falls through to sort, so press-to-sort and drag-to-reorder
  // coexist on the same surface (no dedicated grip needed). The th stays
  // draggable so native drag-to-group-by / drag-out-to-remove still work.
  // A finger is never quite still: it gets the room a long press allows it.
  const DRAG_THRESHOLD_PX = 4;
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLTableCellElement>) => {
    if (e.button !== 0 || isMenuButton(e.target)) return; // left button only
    // A finger that rests on the heading asks for its menu. The browser's own
    // drag starts with the same gesture, so a finger does without it (it still
    // moves the column, below, and the menu groups by it).
    e.currentTarget.draggable = e.pointerType !== "touch";
    const callOffLongPress = watchLongPress(e.nativeEvent, (x, y) => {
      disarmReorderRef.current?.();
      onOpenMenu(column.field, { x, y, fromKeyboard: false });
    });
    // Leave the resize handle (at the end of the heading) alone.
    if (isNearResizeEdge(e.currentTarget, e.clientX)) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const threshold = e.pointerType === "touch" ? STRAY_PX : DRAG_THRESHOLD_PX;
    let started = false;

    const cellUnder = (x: number, y: number): HTMLElement | null =>
      (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(
        ".grid-header-cell",
      ) ?? null;
    const clearTargets = () =>
      document
        .querySelectorAll(".grid-header-cell.pointer-drop-target")
        .forEach((el) => el.classList.remove("pointer-drop-target"));

    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (
          Math.abs(ev.clientX - startX) < threshold &&
          Math.abs(ev.clientY - startY) < threshold
        ) {
          return; // still just a click
        }
        started = true;
        callOffLongPress();
        setIsDragging(true);
        document.body.style.userSelect = "none";
      }
      const cell = cellUnder(ev.clientX, ev.clientY);
      const overIdx = cell?.dataset.colIndex ? Number(cell.dataset.colIndex) : -1;
      clearTargets();
      if (cell && overIdx >= 0 && overIdx !== index) cell.classList.add("pointer-drop-target");
    };

    const release = () => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      disarmReorderRef.current = null;
      if (!started) return;
      document.body.style.userSelect = "";
      setIsDragging(false);
      clearTargets();
    };

    const onUp = (ev: PointerEvent) => {
      release();
      if (!started) return; // never passed the threshold — let the click sort
      // A real drag happened, so swallow the click that follows (else the
      // column would also get sorted on drop).
      suppressClickRef.current = true;
      const cell = cellUnder(ev.clientX, ev.clientY);
      const toIndex = cell?.dataset.colIndex ? Number(cell.dataset.colIndex) : -1;
      if (toIndex >= 0 && toIndex !== index) moveColumn(index, toIndex);
    };

    // The browser took the gesture over (a finger scrolling the list, or a
    // native drag): nothing moves, and no listener stays behind.
    const onCancel = () => release();

    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    disarmReorderRef.current = release;
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const field = column.field;
    setIsResizing(true);
    if (resizeColumn !== field) setResizeColumn(field);

    const startX = e.clientX;
    const startWidth = column.width || 95;
    const towardsEnd = isRightToLeft(e.currentTarget) ? -1 : 1;

    const handleMouseMove = (e: MouseEvent) => {
      const newWidth = Math.max(95, startWidth + (e.clientX - startX) * towardsEnd);
      onResize?.(column.field, newWidth);
    };

    const handleMouseUp = () => {
      // Add a small delay before clearing isResizing to prevent sort trigger
      setTimeout(() => {
        setIsResizing(false);
        setResizeColumn(null);
      }, 100);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  // An active filter on this column (a condition with a value, or a blank /
  // not-blank condition, which needs none).
  const hasActiveFilter = !!filterConfig[column.field]?.conditions?.some(isActiveCondition);

  const isSorted = sortConfig?.field === column.field;
  const ariaSort = !column.sortable
    ? undefined
    : !isSorted
      ? "none"
      : sortConfig?.direction === "asc"
        ? "ascending"
        : "descending";

  return (
    <th
      rowSpan={rowSpan && rowSpan > 1 ? rowSpan : undefined}
      aria-sort={ariaSort}
      // Its words, not its buttons: a screen reader repeats it at every cell.
      aria-labelledby={titleId}
      style={{
        width: column.width || 95,
        ...(pinnedLeftOffset !== undefined && { insetInlineStart: pinnedLeftOffset }),
      }}
      className={`grid-header-cell ${isOver ? "drag-over" : ""} ${
        isDragging ? "dragging" : ""
      }${column.dataType === "number" ? " is-number" : ""}${
        column.dataType === "actions" ? " is-actions" : ""
      }${pinnedLeftOffset !== undefined ? " pinned-left" : ""}`}
      // Used by the pointer-based reorder to resolve the drop-target column.
      data-col-index={index}
      data-field={column.field}
      title={column.headerName}
      draggable
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPointerDown={handleHeaderPointerDown}
      onContextMenu={handleContextMenu}
      onClick={(e) => {
        if (isMenuButton(e.target)) return;
        // Swallow the click that trails a pointer reorder.
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        // Only trigger sort if we're not resizing, and not near the resize handle
        if (column.sortable && !isResizing && !isNearResizeEdge(e.currentTarget, e.clientX)) {
          onSort(column.field);
        }
      }}
    >
      <div className="header-content">
        {/* The label sorts from the keyboard too. Its click is the cell's: the
            whole heading sorts, not only the words. */}
        <span
          id={titleId}
          className={`header-title ${column.sortable ? "sortable" : ""}`}
          {...(column.sortable && {
            role: "button",
            tabIndex: 0,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              onSort(column.field);
            },
          })}
        >
          <span className="header-label">{column.headerName}</span>
          {/* Marks a column that is currently filtered, so a narrowed result set
              is attributable at a glance instead of only via the chips above. */}
          {hasActiveFilter && (
            <span
              className="header-filter-indicator"
              title="This column has an active filter"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="img" // the drawing is an inline svg, not a file
              aria-label="Filtered"
            >
              <Funnel {...SORT_ICON} aria-hidden="true" />
            </span>
          )}
          {/* No sort affordance on a column the server will not sort by
              (`sortable: false` from the column metadata wins). */}
          {column.sortable && (
            <span className={`sort-icon${isSorted ? " is-sorted" : ""}`}>
              {getSortIcon(column.field, sortConfig)}
            </span>
          )}
        </span>
      </div>
      <button
        type="button"
        className="header-menu-button"
        aria-label={`Options for ${column.headerName}`}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        title={`Options for ${column.headerName}`}
        onClick={(e) =>
          onOpenMenu(column.field, {
            ...hangFrom(e.currentTarget),
            // A click made with Enter or the space bar counts no presses.
            fromKeyboard: e.detail === 0,
          })
        }
      >
        <EllipsisVertical {...SORT_ICON} aria-hidden="true" />
      </button>
      <div
        className="resize-handle"
        onMouseDown={handleResizeStart}
        title="Resize column"
      />
    </th>
  );
};

/** The arrow and the words of a band that folds its columns away. */
const BandToggle: React.FC<{ label: string; collapsed: boolean; onToggle: () => void }> = ({
  label,
  collapsed,
  onToggle,
}) => (
  <button
    type="button"
    className="grid-band-toggle"
    onClick={onToggle}
    title={collapsed ? `Expand ${label}` : `Collapse ${label}`}
    aria-expanded={!collapsed}
  >
    <span className="group-header-icon">
      <ChevronRight {...MENU_ICON} />
    </span>
    {label}
  </button>
);

interface GridHeaderProps {
  /** As they are drawn: a column that is grouped by, or folded away in its band, is not visible. */
  columns: Column[];
  /** As the person set them, which is what "Choose columns" shows and changes. */
  chosenColumns: Column[];
  /** The columns the rows are grouped by. */
  groupedFields: string[];
  onGroupBy: (field: string, headerName: string) => void;
  onColumnResize: (field: string, width: number) => void;
  sortConfig: SortConfig | null;
  filterConfig: FilterConfig;
  onSort: SortHandler;
  onFilter: (field: string, conditions: any[], logic: any) => void;
  onColumnVisibilityChange: (field: string, visible: boolean) => void;
  setSortConfig: React.Dispatch<React.SetStateAction<SortConfig | null>>;
  setColumns?: React.Dispatch<React.SetStateAction<Column[]>>;
  showColumnChooser?: boolean;
  // Checkbox selection props
  showCheckboxes?: boolean;
  isAllSelected?: boolean;
  isIndeterminate?: boolean;
  onSelectAll?: () => void;
  // Header search props
  headerSearch?: boolean;
  headerSearchConfig?: HeaderSearchConfig;
  onHeaderSearch?: (field: string, value: string) => void;
  isSearching?: boolean;
  // Collapsible header bands (row-1 groups). When a group label is in
  // `collapsibleGroups`, its band header renders an expand/collapse arrow that
  // calls `onToggleGroupCollapsed`. `collapsedGroups` drives the arrow direction.
  collapsibleGroups?: Set<string>;
  collapsedGroups?: Set<string>;
  onToggleGroupCollapsed?: (label: string) => void;
  // Sub-group (row-2 band) collapse, keyed by sub-group label.
  collapsibleSubGroups?: Set<string>;
  collapsedSubGroups?: Set<string>;
  onToggleSubGroupCollapsed?: (label: string) => void;
  /** Sticky inline-start offset (px) per field for the frozen pinned-left run.
   *  Computed in Grid.tsx, which knows the checkbox column width and the
   *  actually-rendered (possibly scaled) column widths. */
  pinnedLeftOffsets?: Record<string, number>;
  /** Which column's filter dialog is open, and where. Owned by Grid so that the
   *  "active filters" chips can reopen a filter for editing, not just the
   *  header cells. */
  activeFilterDropdown: string | null;
  setActiveFilterDropdown: (field: string | null) => void;
  filterDropdownPosition: { x: number; y: number } | null;
  setFilterDropdownPosition: (position: { x: number; y: number } | null) => void;
  /** The total chosen per column. The totals row is drawn only once there is
   *  one, so the column menu is where the first is chosen. */
  columnAggregates?: Map<string, AggregateType>;
  onAggregateChange?: (field: string, type: AggregateType) => void;
  /**
   * Stable grid identifier. When provided, the Choose-Columns modal shows a
   * "Reset to default" button that wipes THIS user's saved column choices for
   * this grid and refetches the default grid settings in place.
   */
  gridId?: string;
}

interface ColumnMenuState extends MenuPlace {
  field: string;
  /** The menu shows the totals to choose from instead of its own entries. */
  choosingTotal: boolean;
}

export const GridHeader: React.FC<GridHeaderProps> = ({
  columns,
  chosenColumns,
  groupedFields,
  onGroupBy,
  onColumnResize,
  sortConfig,
  filterConfig,
  onSort,
  onFilter,
  onColumnVisibilityChange,
  // setSortConfig is still passed but unused: every sort, including the
  // column menu's, now goes through `onSort` with an explicit direction.
  setColumns,
  showCheckboxes = false,
  isAllSelected = false,
  isIndeterminate = false,
  onSelectAll,
  headerSearch = false,
  headerSearchConfig = {},
  onHeaderSearch,
  isSearching = false,
  collapsibleGroups,
  collapsedGroups,
  onToggleGroupCollapsed,
  collapsibleSubGroups,
  collapsedSubGroups,
  onToggleSubGroupCollapsed,
  pinnedLeftOffsets,
  activeFilterDropdown,
  setActiveFilterDropdown,
  filterDropdownPosition,
  setFilterDropdownPosition,
  columnAggregates,
  onAggregateChange,
  gridId,
}) => {
  const headRef = useRef<HTMLTableSectionElement>(null);
  const [showColumnDropdown, setShowColumnDropdown] = useState(false);
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState | null>(null);
  // Escape dismisses the column menu, matching the row context menu in GridBody.
  const columnMenuOpen = columnMenu !== null;
  React.useEffect(() => {
    if (!columnMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setColumnMenu(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [columnMenuOpen]);

  const [columnSearchTerm, setColumnSearchTerm] = useState("");
  const [pendingColumnVisibility, setPendingColumnVisibility] = useState<
    Record<string, boolean>
  >({});
  // Staged column order while the Choose-Columns modal is open (null = unchanged).
  // Like visibility, it's committed to the grid only on "Apply" and discarded on
  // "Cancel". Stored as an ordered list of fields.
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);

  const visibleColumns = React.useMemo(() => columns.filter((column) => column.visible !== false), [columns]);

  // The chooser list reflects any staged reorder first, then the search filter.
  const orderedColumns: Column[] = (() => {
    if (!pendingOrder) return columns;
    const byField = new Map(columns.map((c) => [c.field, c]));
    const ordered = pendingOrder
      .map((f) => byField.get(f))
      .filter((c): c is Column => !!c);
    // Defensive: keep any column missing from the staged order.
    columns.forEach((c) => {
      if (!pendingOrder.includes(c.field)) ordered.push(c);
    });
    return ordered;
  })();
  const filteredColumns = orderedColumns.filter((column) =>
    column.headerName.toLowerCase().includes(columnSearchTerm.toLowerCase()),
  );

  // Stage a move of `fromField` onto `toField`'s slot (committed on Apply).
  const reorderPending = (fromField: string, toField: string) => {
    if (fromField === toField) return;
    setPendingOrder((prev) => {
      const base = prev ?? columns.map((c) => c.field);
      const fromIdx = base.indexOf(fromField);
      const toIdx = base.indexOf(toField);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...base];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  // Pointer-based drag for the chooser rows (reliable on touch/sticky setups
  // where native HTML5 drag doesn't fire). The grip starts it; on release we
  // reorder onto whichever row is under the pointer (matched by data-chooser-field).
  const handleChooserGripPointerDown =
    (field: string) => (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      document.body.style.userSelect = "none";
      const rowUnder = (x: number, y: number): HTMLElement | null =>
        (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(
          "[data-chooser-field]",
        ) ?? null;
      const clearTargets = () =>
        document
          .querySelectorAll("[data-chooser-field].chooser-drop-target")
          .forEach((el) => el.classList.remove("chooser-drop-target"));
      const onMove = (ev: PointerEvent) => {
        const row = rowUnder(ev.clientX, ev.clientY);
        clearTargets();
        if (row && row.dataset.chooserField && row.dataset.chooserField !== field) {
          row.classList.add("chooser-drop-target");
        }
      };
      const onUp = (ev: PointerEvent) => {
        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onUp, true);
        document.body.style.userSelect = "";
        clearTargets();
        const row = rowUnder(ev.clientX, ev.clientY);
        const toField = row?.dataset.chooserField;
        if (toField && toField !== field) reorderPending(field, toField);
      };
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onUp, true);
    };

  // fromIndex/toIndex are positions within the *visible* columns (what the
  // header renders). Translate them to the corresponding columns by field and
  // reorder the full columns array, so hidden columns don't throw off the
  // indices and cause the wrong (or a hidden) column to move.
  const moveColumn = (fromIndex: number, toIndex: number) => {
    if (!setColumns) return;
    const fromField = visibleColumns[fromIndex]?.field;
    const toField = visibleColumns[toIndex]?.field;
    if (!fromField || !toField || fromField === toField) return;

    setColumns((prevColumns) => {
      const fromIdx = prevColumns.findIndex((c) => c.field === fromField);
      const toIdx = prevColumns.findIndex((c) => c.field === toField);
      if (fromIdx === -1 || toIdx === -1) return prevColumns;
      const newColumns = [...prevColumns];
      const [movedColumn] = newColumns.splice(fromIdx, 1);
      newColumns.splice(toIdx, 0, movedColumn);
      return newColumns;
    });
  };

  // Pin / unpin a column to the left edge. Both the header and the body only
  // treat a *leading* run of `pinned: 'left'` columns as frozen (they stop at
  // the first unpinned column, since a pinned column with unpinned columns to
  // its left has no stable offset). So pinning must also move the column to the
  // end of that run, and unpinning must move it just past the run — otherwise
  // the flag alone would either do nothing or break the columns pinned after it.
  const setColumnPinned = (field: string, pin: boolean) => {
    if (!setColumns) return;
    setColumns((prev) => {
      const target = prev.find((c) => c.field === field);
      if (!target) return prev;

      const updated: Column = pin
        ? { ...target, pinned: "left" }
        : { ...target, pinned: undefined };
      const rest = prev.filter((c) => c.field !== field);

      // First slot after the leading pinned run. Hidden columns are skipped over
      // rather than ending the run — they render nothing, so they can't break it.
      let insertAt = 0;
      for (let i = 0; i < rest.length; i++) {
        const col = rest[i];
        if (col.visible === false) {
          insertAt = i + 1;
          continue;
        }
        if (col.pinned === "left") {
          insertAt = i + 1;
          continue;
        }
        break;
      }

      const next = [...rest];
      next.splice(insertAt, 0, updated);
      return next;
    });
  };

  const getColumnVisibility = (field: string) => {
    return pendingColumnVisibility[field] !== undefined
      ? pendingColumnVisibility[field]
      : chosenColumns.find((col) => col.field === field)?.visible !== false;
  };

  const handleColumnVisibilityToggle = (field: string) => {
    const currentValue = getColumnVisibility(field);

    setPendingColumnVisibility((prev) => ({
      ...prev,
      [field]: !currentValue,
    }));
  };

  const closeColumnChooser = () => {
    setPendingColumnVisibility({});
    setPendingOrder(null);
    setColumnSearchTerm("");
    setShowColumnDropdown(false);
  };

  const handleApplyChanges = () => {
    Object.entries(pendingColumnVisibility).forEach(([field, visible]) => {
      if (onColumnVisibilityChange) {
        onColumnVisibilityChange(field, visible);
      }
    });
    // Commit any staged reorder to the grid's column order.
    if (pendingOrder && setColumns) {
      setColumns((prev) => {
        const byField = new Map(prev.map((c) => [c.field, c]));
        const reordered = pendingOrder
          .map((f) => byField.get(f))
          .filter((c): c is Column => !!c);
        prev.forEach((c) => {
          if (!pendingOrder.includes(c.field)) reordered.push(c);
        });
        return reordered.length === prev.length ? reordered : prev;
      });
    }
    closeColumnChooser();
  };

  // In-flight guard for the "Reset to default" button.
  const [isResetting, setIsResetting] = useState(false);

  // Wipe THIS user's saved column choices for the grid and snap back to the
  // default grid settings (allowed columns + admin-defined order/width). We
  // DELETE the user's overrides, then fire the shared reset event — the grid,
  // useGridSettings and useColumnAccessFilter listen for it and refetch the
  // effective (default) config in place, so no page reload is needed.
  // Recoverable: the user can re-customize afterwards; other users are
  // unaffected.
  const handleResetToDefault = async () => {
    if (!gridId || isResetting) return;
    setIsResetting(true);
    try {
      const result = await getGridAdapters().columnAccess.resetMine(gridId);
      if (!result.isSuccess) {
        console.error("[GridHeader] reset to default failed:", result.message);
        return;
      }
      const detail: GridSettingsResetDetail = { gridId, reason: "user-reset" };
      window.dispatchEvent(new CustomEvent(GRID_SETTINGS_RESET_EVENT, { detail }));
      // Discard any staged (unapplied) chooser edits and close the modal.
      closeColumnChooser();
    } catch (err) {
      console.error("[GridHeader] reset to default error:", safeErrorSummary(err));
    } finally {
      setIsResetting(false);
    }
  };

  const handleOpenMenu = (field: string, place: MenuPlace) =>
    setColumnMenu({ field, ...place, choosingTotal: false });

  const handleColumnMenuClose = () => setColumnMenu(null);

  // Best-fit widths of the visible columns, by field: the heading and every
  // drawn cell of THIS table, measured in the type they are set in.
  const measureColumnWidths = (): Record<string, number> => {
    const table = headRef.current?.closest("table");
    const context = document.createElement("canvas").getContext("2d");
    if (!table || !context) return {};
    const family = getComputedStyle(table).fontFamily || "sans-serif";
    const firstCell = showCheckboxes ? 1 : 0;
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody > tr.grid-row"));

    const widths: Record<string, number> = {};
    visibleColumns.forEach((column, columnIndex) => {
      // The heading, its padding, the sort arrow and the menu button.
      context.font = `500 12px ${family}`;
      let width = Math.max(95, context.measureText(column.headerName).width + 54);
      context.font = `400 13px ${family}`;
      rows.forEach((row) => {
        const text = row.children[firstCell + columnIndex]?.textContent || "";
        width = Math.max(width, context.measureText(text).width + 26);
      });
      widths[column.field] = Math.ceil(Math.min(width, 400));
    });
    return widths;
  };

  const applyWidths = (widths: Record<string, number>) =>
    setColumns?.((prev) =>
      prev.map((col) =>
        widths[col.field] === undefined ? col : { ...col, width: widths[col.field] },
      ),
    );

  const bestFitColumn = (field: string) => {
    const width = measureColumnWidths()[field];
    if (width !== undefined) applyWidths({ [field]: width });
  };

  const bestFitAllColumns = () => applyWidths(measureColumnWidths());

  const openColumnChooser = () => {
    const initialState: Record<string, boolean> = {};
    chosenColumns.forEach((col) => {
      initialState[col.field] = col.visible !== false;
    });
    setPendingColumnVisibility(initialState);
    setShowColumnDropdown(true);
  };

  // The totals a column can show. The same list hangs on the totals row itself.
  const renderTotalChoices = (field: string) => {
    const chosen = columnAggregates?.get(field) ?? "none";
    const choose = (type: AggregateType) => {
      onAggregateChange?.(field, type);
      handleColumnMenuClose();
    };
    return (
      <>
        {AGGREGATE_CHOICES.map((choice) => (
          <GridMenuItem
            key={choice.type}
            checked={chosen === choice.type}
            onSelect={() => choose(choice.type)}
          >
            {choice.label}
          </GridMenuItem>
        ))}
        <GridMenuDivider />
        <GridMenuItem checked={chosen === "none"} onSelect={() => choose("none")}>
          No total
        </GridMenuItem>
      </>
    );
  };

  // The column menu's entries. The ways in: the button in the heading, a
  // right-click, the menu key with the heading focused, a finger resting on it.
  const renderColumnMenuItems = (menu: ColumnMenuState) => {
    const { field } = menu;
    const close = handleColumnMenuClose;
    const column = columns.find((col) => col.field === field);
    // G-12: a blank / not-blank condition has no value but is an active filter.
    const hasActiveFilter = !!filterConfig[field]?.conditions?.some(isActiveCondition);
    // Server metadata `sortable: false` removes every sort affordance.
    const canSort = column?.sortable !== false;
    const total = columnAggregates?.get(field) ?? "none";

    /** One entry: do it, then close. */
    const item = (icon: React.ReactNode, label: React.ReactNode, run: () => void, hint?: React.ReactNode) => (
      <GridMenuItem
        icon={icon}
        iconClassName="column-menu-icon"
        hint={hint}
        onSelect={() => {
          run();
          close();
        }}
      >
        {label}
      </GridMenuItem>
    );

    return (
      <>
        {canSort && (
          <>
            {/* An explicit direction: the menu used to send the header's
                toggle step to the server while showing its own choice. */}
            {item(<ArrowUp {...MENU_ICON} />, "Sort ascending", () => onSort(field, false, "asc"))}
            {item(<ArrowDown {...MENU_ICON} />, "Sort descending", () => onSort(field, false, "desc"))}
            {/* G-10: no sort at all — the request then carries no sortColumn
                and the server applies its default. */}
            {sortConfig?.field === field &&
              item(<X {...MENU_ICON} />, "Clear sort", () => onSort(field, false, null))}
            <GridMenuDivider />
          </>
        )}

        {column?.filterable &&
          item(<Funnel {...MENU_ICON} />, "Filter", () => {
            setFilterDropdownPosition({ x: menu.x, y: menu.y });
            setActiveFilterDropdown(field);
          })}
        {hasActiveFilter &&
          item(<FunnelX {...MENU_ICON} />, "Clear filter", () => onFilter(field, [], "AND"))}
        {(column?.filterable || hasActiveFilter) && <GridMenuDivider />}

        {item(
          column?.pinned === "left" ? <PinOff {...MENU_ICON} /> : <Pin {...MENU_ICON} />,
          column?.pinned === "left" ? "Unpin column" : "Pin column",
          () => setColumnPinned(field, column?.pinned !== "left"),
        )}
        {item(<MoveHorizontal {...MENU_ICON} />, "Fit width", () => bestFitColumn(field))}
        {item(<MoveHorizontal {...MENU_ICON} />, "Fit all widths", bestFitAllColumns)}

        <GridMenuDivider />
        {item(<Layers {...MENU_ICON} />, <>Group by {column?.headerName ?? "column"}</>, () => {
          if (column) onGroupBy(field, column.headerName);
        })}
        {onAggregateChange && column?.dataType !== "actions" && (
          <GridMenuItem
            icon={<Sigma {...MENU_ICON} />}
            iconClassName="column-menu-icon"
            hint={AGGREGATE_CHOICES.find((choice) => choice.type === total)?.label}
            onSelect={() => setColumnMenu({ ...menu, choosingTotal: true })}
          >
            Total
          </GridMenuItem>
        )}

        <GridMenuDivider />
        {visibleColumns.length > 1 &&
          item(<EyeOff {...MENU_ICON} />, "Hide column", () => onColumnVisibilityChange(field, false))}
        {item(<Columns3 {...MENU_ICON} />, "Choose columns", openColumnChooser)}
        {item(<Eye {...MENU_ICON} />, "Show all columns", () =>
          columns.forEach((col) => {
            if (onColumnVisibilityChange) onColumnVisibilityChange(col.field, true);
          }),
        )}
      </>
    );
  };

  // Compute multi-tier column bands. Each column's (group, subGroup) pair comes
  // from its Column props alone. (The source grid also guessed bands from field
  // names for a tender report — "debit", "cash", "gift" — which put an "Actual
  // Cash" band over any ERP column that happened to be called `debit`.)
  //
  // With sub-groups the header renders 3 rows:
  //   row 1 (group):     e.g. Actual Cash | Gift
  //   row 2 (subGroup):  e.g. CREDIT CARD; other cols span rows 2-3
  //   row 3 (column):    the columns themselves
  //
  // When NO column has a subGroup, the grid renders the 2-row layout.
  const { row1Groups, row2Plan, row3Indices, hasRow3, hasGroups, hasSubGroups } = React.useMemo(() => {
    const deriveGroup = (col: Column): string | null => col.group || null;
    const deriveSubGroup = (col: Column): string | null => col.subGroup || null;

    const resolved = visibleColumns.map((col) => ({
      group: deriveGroup(col),
      subGroup: deriveSubGroup(col),
    }));

    // Row 1: merge consecutive columns with the same group.
    const r1: { label: string | null; span: number }[] = [];
    {
      let currentLabel: string | null = null;
      let currentSpan = 0;
      resolved.forEach((r, idx) => {
        if (idx === 0) {
          currentLabel = r.group;
          currentSpan = 1;
        } else if (r.group === currentLabel) {
          currentSpan += 1;
        } else {
          r1.push({ label: currentLabel, span: currentSpan });
          currentLabel = r.group;
          currentSpan = 1;
        }
      });
      if (resolved.length > 0) r1.push({ label: currentLabel, span: currentSpan });
    }

    // Build the row-2 render plan. Each visible column either:
    //   - belongs to a sub-group band (consecutive same group+subGroup), or
    //   - is a plain column whose header leaf renders in row 2 and spans down
    //     into row 3 (rowSpan) so it lines up with the sub-group children.
    // A collapsed sub-group shows only its summary column, rendered as a single
    // merged band cell (rowSpan over rows 2-3) carrying an expand arrow.
    type Row2Cell =
      | { kind: "leaf"; index: number }
      | {
          kind: "band";
          label: string;
          span: number;
          startIndex: number;
          collapsed: boolean;
          collapsible: boolean;
        };
    const row2Plan: Row2Cell[] = [];
    const row3Indices: number[] = [];
    {
      let i = 0;
      while (i < resolved.length) {
        const { group, subGroup } = resolved[i];
        if (subGroup) {
          let j = i;
          while (
            j < resolved.length &&
            resolved[j].group === group &&
            resolved[j].subGroup === subGroup
          ) {
            j++;
          }
          const collapsed = !!collapsedSubGroups?.has(subGroup);
          row2Plan.push({
            kind: "band",
            label: subGroup,
            span: j - i,
            startIndex: i,
            collapsed,
            collapsible: !!collapsibleSubGroups?.has(subGroup),
          });
          // Expanded sub-group children get their own leaves in row 3. A
          // collapsed sub-group has only its summary column, covered by the
          // merged band cell, so it contributes no row-3 leaf.
          if (!collapsed) for (let k = i; k < j; k++) row3Indices.push(k);
          i = j;
        } else {
          row2Plan.push({ kind: "leaf", index: i });
          i += 1;
        }
      }
    }

    const hasSubGroups = resolved.some((r) => !!r.subGroup);
    const hasRow3 = row3Indices.length > 0;

    return {
      row1Groups: r1,
      row2Plan,
      row3Indices,
      hasRow3,
      hasGroups: r1.some((g) => g.label),
      hasSubGroups,
    };
  }, [visibleColumns, collapsedSubGroups, collapsibleSubGroups]);

  const hasColumnGroups = hasGroups;
  // Header rows = optional group band (row 1) + the leaf/band row (row 2) +
  // optional expanded-sub-group leaf row (row 3).
  const totalHeaderRows = (hasGroups ? 1 : 0) + 1 + (hasRow3 ? 1 : 0);
  // Plain/collapsed leaves span down into row 3 to line up with expanded
  // sub-group children when any sub-group is expanded.
  const leafRowSpan = hasRow3 ? 2 : 1;

  // Offsets for the frozen run come from Grid.tsx (`pinnedLeftOffsets`), the
  // only place that knows the checkbox column's width and the actually rendered
  // column widths. Don't recompute them here — that's how the frozen block
  // ended up 50px to the left of where it belonged.

  const renderLeaf = (index: number, rowSpan: number) => {
    const column = visibleColumns[index];
    return (
      <DraggableHeaderCell
        key={column.field}
        column={column}
        index={index}
        moveColumn={moveColumn}
        onSort={onSort}
        sortConfig={sortConfig}
        filterConfig={filterConfig}
        onOpenMenu={handleOpenMenu}
        isMenuOpen={columnMenu?.field === column.field}
        onResize={onColumnResize}
        pinnedLeftOffset={pinnedLeftOffsets?.[column.field]}
        rowSpan={rowSpan}
      />
    );
  };

  const renderCheckboxHeader = (rowSpan: number = 1) =>
    showCheckboxes && (
      <th className="grid-check-cell" rowSpan={rowSpan}>
        <input
          type="checkbox"
          data-header-checkbox="true"
          aria-label="Select all rows"
          checked={isAllSelected}
          ref={(input) => {
            if (input) {
              input.indeterminate = isIndeterminate;
            }
          }}
          onChange={onSelectAll}
        />
      </th>
    );

  return (
    <>
      <thead ref={headRef}>
        {/* Row 1: top-level Type band (e.g. "Actual Cash" / "Gift" for Tender Totals). */}
        {hasColumnGroups && (
          <tr>
            {/* Checkbox spans all header rows below (group + optional sub-group + column row). */}
            {renderCheckboxHeader(totalHeaderRows)}
            {row1Groups.map((group, idx) => {
              const label = group.label ?? "";
              const isCollapsible =
                !!label && !!collapsibleGroups?.has(label) && !!onToggleGroupCollapsed;
              return (
                <th
                  key={`group-${idx}`}
                  className="grid-header-group-cell"
                  colSpan={group.span}
                >
                  {isCollapsible ? (
                    <BandToggle
                      label={label}
                      collapsed={!!collapsedGroups?.has(label)}
                      onToggle={() => onToggleGroupCollapsed!(label)}
                    />
                  ) : (
                    label
                  )}
                </th>
              );
            })}
          </tr>
        )}

        {/* Row 2: sub-group bands (e.g. collapsed/expanded "CREDIT CARD") interleaved
            with plain leaves. A plain leaf renders here and spans down into row 3
            (rowSpan=leafRowSpan) so it lines up with expanded sub-group children. A
            collapsed sub-group renders as a single merged band cell (rowSpan=leafRowSpan)
            over its summary column, carrying an expand arrow. */}
        {hasSubGroups && (
          <tr>
            {/* Checkbox lives here when there is no separate row-1 group band. */}
            {!hasColumnGroups && renderCheckboxHeader(totalHeaderRows)}
            {row2Plan.map((cell, idx) => {
              if (cell.kind === "leaf") {
                return renderLeaf(cell.index, leafRowSpan);
              }
              const isCollapsible = cell.collapsible && !!onToggleSubGroupCollapsed;
              return (
                <th
                  key={`subgroup-${idx}`}
                  className="grid-header-group-cell"
                  colSpan={cell.span}
                  rowSpan={cell.collapsed ? leafRowSpan : 1}
                >
                  {isCollapsible ? (
                    <BandToggle
                      label={cell.label}
                      collapsed={cell.collapsed}
                      onToggle={() => onToggleSubGroupCollapsed!(cell.label)}
                    />
                  ) : (
                    cell.label
                  )}
                </th>
              );
            })}
          </tr>
        )}

        {/* Row 3: leaves of expanded sub-groups only. */}
        {hasRow3 && (
          <tr>{row3Indices.map((index) => renderLeaf(index, 1))}</tr>
        )}

        {/* Legacy single leaf row when no column declares a sub-group. */}
        {!hasSubGroups && (
          <tr>
            {/* Checkbox column header when there is no separate group row */}
            {!hasColumnGroups && renderCheckboxHeader(1)}
            {visibleColumns.map((_, index) => renderLeaf(index, 1))}
          </tr>
        )}

        {/* Header Search Row */}
        {headerSearch && onHeaderSearch && (
          <HeaderSearchRow
            columns={columns}
            showCheckboxes={showCheckboxes}
            pinnedLeftOffsets={pinnedLeftOffsets}
            headerSearchConfig={headerSearchConfig}
            onHeaderSearch={onHeaderSearch}
            isSearching={isSearching}
          />
        )}
      </thead>

      {/* The column menu */}
      {columnMenu && (
        <GridMenu
          // The two lists are two menus: the second takes the focus afresh.
          key={columnMenu.choosingTotal ? "total" : "column"}
          label={columnMenu.choosingTotal ? "Total" : "Column options"}
          className="column-context-menu"
          x={columnMenu.x}
          y={columnMenu.y}
          yAbove={columnMenu.yAbove}
          focusFirst={columnMenu.fromKeyboard || columnMenu.choosingTotal}
          scrim
          onClose={handleColumnMenuClose}
        >
          {columnMenu.choosingTotal
            ? renderTotalChoices(columnMenu.field)
            : renderColumnMenuItems(columnMenu)}
        </GridMenu>
      )}

      {showColumnDropdown && (
        <ColumnChooserDialog
          columnCount={columns.length}
          columns={filteredColumns}
          searchTerm={columnSearchTerm}
          onSearch={setColumnSearchTerm}
          isVisible={getColumnVisibility}
          isGrouped={(field) => groupedFields.includes(field)}
          onToggle={handleColumnVisibilityToggle}
          onGripPointerDown={handleChooserGripPointerDown}
          onReset={gridId ? handleResetToDefault : undefined}
          isResetting={isResetting}
          onCancel={closeColumnChooser}
          onApply={handleApplyChanges}
        />
      )}

      {activeFilterDropdown && (
        <FilterDropdown
          field={activeFilterDropdown}
          column={
            columns.find((col) => col.field === activeFilterDropdown) || {
              field: activeFilterDropdown,
            }
          }
          filterConfig={filterConfig}
          onFilterChange={(field: string, conditions: any[], logic: any) => {
            onFilter(field, conditions, logic);
          }}
          onClose={() => setActiveFilterDropdown(null)}
          position={filterDropdownPosition}
        />
      )}
    </>
  );
};
