import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ServerGrid,
  useGridSettings,
  type Column,
  type CustomContextMenuItem,
  type GridFilterBar,
  type PDFExportOptions,
} from '@medicore/data-grid';
import { useExportModal } from '@medicore/data-export/hooks';
import { useTranslation } from 'react-i18next';
import { translateKey } from '@/i18n';
import { GridFiltersContext } from '@/components/grid/filters';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { useScreenRefresh, useScreenRefreshToken } from '@/components/screen/ScreenRefresh';
import { useAuth } from '@/hooks/useAuth';
import { useTouchScreen } from '@/hooks/useMediaQuery';
import { P, type PermissionRequirement } from '@/types/permissions';
import { useFormat } from '@/utils/format';

/**
 * The list-screen template (ported from the NSS portal): every list page is a
 * column file, a grid id and a route. The rules it enforces, each one a bug
 * that already happened once:
 *
 *  1. `gridId` always reaches the export, or the export ignores the grid's
 *     filters and produces the whole table (WEB-319).
 *  2. `requiredFields` is a stable reference — callers pass a module-scope
 *     array — or the request is rebuilt and re-fetched every render.
 *  3. The first request waits for the column settings (`columnsReady`), or it
 *     goes out wide and is immediately superseded (WEB-316).
 *  4. No default sort column is invented here: the server's grid definition
 *     supplies it through the column-access response (G-10).
 *
 * Loading, empty and error states are the grid's own, so no page hand-rolls them.
 */

const ExportModal = lazy(() =>
  import('@medicore/data-export/modal').then((module) => ({ default: module.default })),
);

const NO_REQUIRED_FIELDS: string[] = ['id'];
const NO_PARAMS: Record<string, unknown> = {};

type Row = Record<string, unknown>;

/** Everything a server grid needs, wherever it is drawn. */
export interface ResourceGridOptions<TRow extends object = Row> {
  /** Permanent once shipped: it keys every user's stored column settings. */
  gridId: string;
  /** Relative to the API client's baseURL — `/users`, not `/api/users`. */
  apiUrl: string;
  columns: Column[];
  /** Fields the page reads even when their column is hidden. MODULE SCOPE. */
  requiredFields?: string[];
  /**
   * The grid's declared parameters (a toolbar's filters). MEMOISE: a new
   * object is a new request, and the grid starts again from the first page.
   */
  additionalParams?: Record<string, unknown>;
  /**
   * Change it to make the grid re-fetch — after a delete or a status change.
   * The grid owns its own fetching, so invalidating a query key does nothing
   * to it; it does re-fetch when its parameters change, so the token rides
   * along as one (the server ignores parameters a grid did not declare).
   */
  refreshToken?: string | number;
  exportFilename?: string;
  /** Gates the Export button (the server enforces it on `export=true`). */
  exportPermission?: PermissionRequirement;
  pdfOptions?: PDFExportOptions;
  /**
   * Opens a record: a double-click, or "View details" in the row menu. A
   * single click only SELECTS — someone reading across a row keeps their place.
   */
  onOpen?: (row: TRow) => void;
  /** "Edit" in the row menu. Omit when the user may not edit. */
  onEdit?: (row: TRow) => void;
  /** "Delete" in the row menu. The page confirms; the menu only asks. */
  onDelete?: (row: TRow) => void;
  /** Further row-menu entries (activate, reset password…). */
  rowMenuItems?: CustomContextMenuItem[];
  emptyMessage?: string;
  /** The order until somebody sorts, where the server's own does not suit what is asked for. */
  unsorted?: { column: string; direction: 'asc' | 'desc' };
  /** A filter outside the grid narrows it: an empty table then says that nothing matches. */
  hostFiltered?: boolean;
  /** Joins the grid's filters to a toolbar with `ClearFilters` in it. */
  filterBar?: GridFilterBar;
  pageSize?: number;
  /**
   * Clamp the rows to the window so the footer stays visible (a list page).
   * `false` for a grid in a frame of fixed height — `GridCard` does this.
   */
  fitToViewport?: boolean;
}

interface ResourceGrid {
  /** The grid itself; place it in a sized frame. */
  grid: React.ReactNode;
  /** The Export button, or null when the user may not export this grid. */
  exportButton: React.ReactNode;
  /** The export dialog, mounted while open. */
  exportModal: React.ReactNode;
  /** Rows the grid reports for the current filters; null until it has asked once. */
  totalRecords: number | null;
  /** Fetches the rows again, keeping the filters; busy until they arrive. */
  refresh: () => void;
  refreshing: boolean;
}

/** The grid, its column settings and its export — shared by the list page and the embedded card. */
function useResourceGrid<TRow extends object>(
  {
    gridId,
    apiUrl,
    columns: defaultColumns,
    requiredFields = NO_REQUIRED_FIELDS,
    additionalParams = NO_PARAMS,
    refreshToken,
    exportFilename,
    exportPermission = P.Report.Export,
    pdfOptions,
    onOpen,
    onEdit,
    onDelete,
    rowMenuItems,
    emptyMessage,
    hostFiltered,
    unsorted,
    filterBar,
    pageSize = 50,
    fitToViewport = true,
  }: ResourceGridOptions<TRow>,
  title: string,
): ResourceGrid {
  const { t } = useTranslation();
  const { can } = useAuth();

  const {
    columns,
    updateColumnVisibility,
    updateColumnWidth,
    updateColumns,
    columnAggregates,
    updateColumnAggregate,
    columnsReady,
    access,
  } = useGridSettings(gridId, defaultColumns);

  const [totalRecords, setTotalRecords] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const gridDataRef = useRef<Row[]>([]);

  // Refreshed with its screen (a tab's Refresh) or on its own: either changes the request, and
  // the grid fetches its rows again. Busy until they arrive — or a while, if they never do.
  const screenToken = useScreenRefreshToken();
  const [reloads, setReloads] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshTimer = useRef<number | undefined>(undefined);
  const startRefreshing = useCallback(() => {
    setRefreshing(true);
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => setRefreshing(false), 15_000);
  }, []);
  const refresh = useCallback(() => {
    startRefreshing();
    setReloads((count) => count + 1);
  }, [startRefreshing]);
  const [seenScreenToken, setSeenScreenToken] = useState(screenToken);
  if (seenScreenToken !== screenToken) {
    setSeenScreenToken(screenToken);
    setRefreshing(true);
  }
  useEffect(() => () => window.clearTimeout(refreshTimer.current), []);

  const exportModal = useExportModal({
    gridId,
    columns,
    filename: exportFilename ?? gridId,
    fetchAllData: async () => gridDataRef.current,
    pdfOptions: pdfOptions ?? { title, orientation: 'landscape' },
  });

  const handleDataChange = useCallback((rows: Row[]) => {
    gridDataRef.current = rows;
    setLoaded(true);
    window.clearTimeout(refreshTimer.current);
    setRefreshing(false);
  }, []);

  // How many there are is not known, so the page does not say "0" over the message.
  const handleLoadFailed = useCallback(() => {
    setLoaded(false);
    window.clearTimeout(refreshTimer.current);
    setRefreshing(false);
  }, []);

  const selectRow = useCallback((row: Row) => setSelectedId(String(row.id)), []);
  // A finger does not double-click: on a touch screen one tap opens the record.
  const touch = useTouchScreen();
  const tapRow = useCallback(
    (row: Row) => {
      selectRow(row);
      onOpen?.(row as unknown as TRow);
    },
    [selectRow, onOpen],
  );
  const rowClassName = useCallback(
    (row: Row) => (String(row.id) === selectedId ? 'grid-row-selected' : ''),
    [selectedId],
  );

  const gridParams = useMemo(
    () =>
      refreshToken === undefined && screenToken === 0 && reloads === 0
        ? additionalParams
        : { ...additionalParams, _r: `${refreshToken ?? ''}.${screenToken}.${reloads}` },
    [additionalParams, refreshToken, screenToken, reloads],
  );

  const mayExport = can(exportPermission) && access?.exportable !== false;

  const grid = (
    <ServerGrid
      gridId={gridId}
      columns={columns}
      columnsReady={columnsReady}
      leanPayload
      requiredFields={requiredFields}
      serverSide
      apiUrl={apiUrl}
      methodType="GET"
      pageSize={pageSize}
      pagination
      infiniteScroll
      headerSearch
      columnChooser
      title={title}
      fitToViewport={fitToViewport}
      {...(emptyMessage ? { emptyMessage } : {})}
      {...(hostFiltered ? { hostFiltered } : {})}
      {...(unsorted ? { unsorted } : {})}
      {...(filterBar ? { filterBar } : {})}
      additionalParams={gridParams}
      columnAggregates={columnAggregates}
      onAggregateChange={updateColumnAggregate}
      onColumnVisibilityChange={updateColumnVisibility}
      onColumnWidthChange={updateColumnWidth}
      onColumnsChange={updateColumns}
      setTotalRecords={setTotalRecords}
      onDataChange={handleDataChange}
      onLoadFailed={handleLoadFailed}
      getRowId={(row: Row) => String(row.id)}
      onRowClick={touch && onOpen ? tapRow : selectRow}
      getRowClassName={rowClassName}
      {...(rowMenuItems && rowMenuItems.length > 0 ? { customContextMenuItems: rowMenuItems } : {})}
      {...(onOpen
        ? {
            onRowDoubleClick: (row: Row) => onOpen(row as unknown as TRow),
            // Where opening a record is editing it, the menu says so once.
            ...(onEdit === onOpen ? {} : { onView: (row: Row) => onOpen(row as unknown as TRow) }),
          }
        : {})}
      {...(onEdit ? { onEdit: (row: Row) => onEdit(row as unknown as TRow) } : {})}
      {...(onDelete ? { onDelete: (row: Row) => onDelete(row as unknown as TRow) } : {})}
    />
  );

  return {
    grid,
    exportButton: mayExport ? (
      <Button size="sm" onClick={exportModal.open}>
        {t('common.export')}
      </Button>
    ) : null,
    exportModal: exportModal.isOpen ? (
      <Suspense fallback={null}>
        <ExportModal {...exportModal.modalProps} />
      </Suspense>
    ) : null,
    totalRecords: loaded ? totalRecords : null,
    refresh,
    refreshing,
  };
}

export interface ResourceListPageProps<
  TRow extends object = Row,
> extends ResourceGridOptions<TRow> {
  /** i18n namespace: resolves `{i18nKey}.title`, `{i18nKey}.subtitle` (with `count`, and `shown`: the count as the clinic writes numbers) and `{i18nKey}.empty`. */
  i18nKey?: string;
  /** Overrides the i18n title. */
  title?: string;
  /** Rendered in the header, before the export button. */
  actions?: React.ReactNode;
  /** Filters above the grid: `LookupFilter`, `ChoiceFilter`, `ToggleFilter` in a `GridToolbar`. */
  toolbar?: React.ReactNode;
  /** Rendered after the grid: the page's confirmation dialogs. */
  dialogs?: React.ReactNode;
}

export function ResourceListPage<TRow extends object = Row>({
  i18nKey,
  title: titleOverride,
  actions,
  toolbar,
  dialogs,
  ...options
}: ResourceListPageProps<TRow>) {
  const title = titleOverride ?? (i18nKey ? translateKey(`${i18nKey}.title`) : options.gridId);
  const emptyMessage =
    options.emptyMessage ?? (i18nKey ? translateKey(`${i18nKey}.empty`) : undefined);
  // The toolbar's button clears the grid's filters, and the grid's clears the toolbar's.
  const [filtered, setFiltered] = useState(false);
  const clearGrid = useRef<(() => void) | null>(null);
  const clearToolbar = useRef<(() => void) | null>(null);
  const setToolbarClear = useCallback((clear: () => void) => {
    clearToolbar.current = clear;
  }, []);
  const filterBar = useMemo<GridFilterBar>(
    () => ({ onFiltered: setFiltered, clear: clearGrid, onClear: () => clearToolbar.current?.() }),
    [],
  );
  const filters = useMemo(
    () => ({ filtered, clear: () => clearGrid.current?.(), setToolbarClear }),
    [filtered, setToolbarClear],
  );
  const { grid, exportButton, exportModal, totalRecords, refresh, refreshing } =
    useResourceGrid<TRow>(
      {
        ...(toolbar ? { filterBar } : {}),
        // The toolbar's filters are the grid's parameters: one that is set is a filter in force.
        hostFiltered:
          Boolean(toolbar) &&
          Object.values(options.additionalParams ?? NO_PARAMS).some(
            (value) => value !== undefined && value !== '',
          ),
        ...options,
        ...(emptyMessage ? { emptyMessage } : {}),
      },
      title,
    );
  // In a tab, the whole screen refreshes — every grid on it; outside one, this grid.
  const screen = useScreenRefresh();
  const format = useFormat();
  // The line keeps its place while the first rows are on their way, and never says "0" too early.
  const subtitle = i18nKey
    ? totalRecords === null
      ? '\u00a0'
      : translateKey(`${i18nKey}.subtitle`, {
          count: totalRecords,
          shown: format.number(totalRecords),
        })
    : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title={title}
        subtitle={subtitle}
        onRefresh={screen.inScreen ? screen.refresh : refresh}
        refreshing={refreshing}
        actions={
          <>
            {exportButton}
            {actions}
          </>
        }
      />

      {toolbar ? (
        <GridFiltersContext.Provider value={filters}>{toolbar}</GridFiltersContext.Provider>
      ) : null}

      {/*
       * The grid draws its own header band and pagination bar; the frame clips,
       * or its square corners poke through the rounded ones.
       */}
      <div className="min-h-[20rem] flex-1 overflow-hidden rounded-lg border border-rule bg-surface">
        {grid}
      </div>

      {exportModal}
      {dialogs}
    </div>
  );
}

export interface GridCardProps<TRow extends object = Row> extends ResourceGridOptions<TRow> {
  title: string;
  hint?: React.ReactNode;
  /** Beside the Export button in the card's header. */
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  /** Height of the grid inside the card; a Tailwind height class. */
  heightClass?: string;
  /** Heading level, so a card inside a section keeps the document outline honest. */
  as?: 'h2' | 'h3';
}

/**
 * A server grid embedded in a page (a product's movements, the category list
 * beside its tree): the same grid, settings and export as a list page, in a
 * card of fixed height instead of a whole screen.
 */
export function GridCard<TRow extends object = Row>({
  title,
  hint,
  actions,
  toolbar,
  heightClass = 'h-[28rem]',
  as = 'h2',
  ...options
}: GridCardProps<TRow>) {
  // The card's height frames the grid; measured against the window, a card
  // below the fold would squeeze its rows to nothing.
  const { grid, exportButton, exportModal } = useResourceGrid<TRow>(
    { fitToViewport: false, ...options },
    title,
  );
  return (
    <Card className="overflow-hidden">
      <CardHeader
        overGrid
        title={title}
        hint={hint}
        as={as}
        divided={!toolbar}
        actions={
          actions || exportButton ? (
            <>
              {exportButton}
              {actions}
            </>
          ) : undefined
        }
      />
      {toolbar ? <div className="px-3 pb-3 pointer-coarse:px-2.5">{toolbar}</div> : null}
      <div className={`${heightClass} ${toolbar ? 'border-t border-rule' : ''}`}>{grid}</div>
      {exportModal}
    </Card>
  );
}
