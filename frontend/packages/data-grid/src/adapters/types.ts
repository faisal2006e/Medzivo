import type { GridExporters } from '../types/export';
import type { GridDateInput, GridFormat } from './format';

/**
 * Everything the grid needs from its host application.
 *
 * The package ships no endpoint URLs and no product vocabulary — that is what
 * makes it reusable rather than a folder that happens to live under
 * `packages/`. Each entry replaces a direct import the grid carried in
 * BackOffice-Web.
 *
 * The column-access DTOs mirror the MediCore server contract
 * (docs/11-phase1-api-contract.md § 6) field for field: the host passes the
 * `/api/grid-column-access/me/{gridId}` response straight through, so a
 * renamed field here would silently drop server metadata.
 */

// ---------------------------------------------------------------- HTTP

export interface HttpRequestConfig {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | string;
  url: string;
  /** Query string, for GET. */
  params?: Record<string, unknown>;
  /** Body, for POST. */
  data?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * The envelope every grid endpoint answers with.
 *
 * PascalCase variants are tolerated because BackOffice's API returned them on
 * some routes; the MediCore API is camelCase-only, and the tolerance is a
 * defensive read rather than a supported shape.
 */
export interface GridApiEnvelope<TRow = any> {
  isSuccess?: boolean;
  statusCode?: number;
  message?: string;
  errors?: any;
  response?: GridApiPage<TRow> | null;
  Response?: GridApiPage<TRow> | null;
  [key: string]: any;
}

export interface GridApiPage<TRow = any> {
  data?: TRow[];
  Data?: TRow[];
  totalRecords?: number;
  recordsFiltered?: number;
  currentPage?: number;
  pageSize?: number;
  [key: string]: any;
}

export interface HttpResponse<T = GridApiEnvelope> {
  data: T;
  status?: number;
}

/**
 * Was: a direct `axios` import.
 *
 * The host passes its own configured client, so the grid inherits the app's
 * interceptors — auth header, token refresh, error mapping — instead of
 * maintaining a second, subtly different HTTP stack.
 */
export interface HttpAdapter {
  request<T = GridApiEnvelope>(config: HttpRequestConfig): Promise<HttpResponse<T>>;
}

/**
 * Was: `useAppSelector((state) => state.auth)`, reading the access token out of
 * a Redux store the package should know nothing about.
 */
export interface AuthAdapter {
  getHeaders(): Record<string, string>;
}

// ------------------------------------------------- column access / settings

export interface ApiResult<T> {
  isSuccess: boolean;
  message: string;
  response: T | null;
}

/** The wire spelling of a column type (`GridColumnType.WireTypeName()` server-side). */
export type GridColumnDataType = 'string' | 'number' | 'boolean' | 'date' | 'datetime' | 'time' | 'uuid';

/**
 * One column of the column-access response, and one item of the save payload.
 *
 * G-2: the server lists ONLY the columns the caller may see. A column that is
 * absent from the response is permission-restricted (or unknown) and the grid
 * removes it from the table, the column chooser, the menus and every request.
 * A column the USER hid is still listed, with `allowedToView: false`, so it
 * stays in the chooser unticked and can be turned back on.
 */
export interface ColumnAccessItemDto {
  field: string;
  /** The caller's effective visibility (system default ⊕ user override). */
  allowedToView: boolean;
  /** Display-label override. Null means "use the column definition's header". */
  displayName?: string | null;
  /** Position override, lower first. Null means "natural order". G-11: persisted as the column index. */
  sortOrder?: number | null;
  /** Pixel width override. Null means "natural width". */
  width?: number | null;
  /** Footer aggregate: sum / avg / count / min / max. Null means none. */
  aggregateType?: string | null;
  /** Column frozen to the left edge. G-11: persisted and restored. */
  isPinned?: boolean | null;

  // ── Server metadata (read-only; ignored on outgoing save payloads) ──────
  /** How the server types the column: drives filter coercion and WEB-318's header-search operator. */
  dataType?: GridColumnDataType;
  /** False: the server rejects filters on this column, so the grid offers none. */
  filterable?: boolean;
  /** False: the server rejects sorting by this column, so the grid offers no sort affordance. */
  sortable?: boolean;
  /** False: the column is left out of exports. */
  exportable?: boolean;
  /** Footer aggregate the grid definition suggests for the column (`sum`, `avg`, `min`, `max`, `count`, `none`). */
  aggregate?: string | null;

  /**
   * @deprecated BackOffice/NSS flag; the MediCore server never sends it because it
   * simply leaves restricted columns out. Still honoured (treated exactly like
   * an absent column) so a legacy payload cannot leak a restricted column.
   */
  isTenantRestricted?: boolean;
}

export interface GridColumnAccessResponseDto {
  gridId: string;
  columns: ColumnAccessItemDto[];
  /**
   * G-10: the grid definition's default sort. The grid shows it as the initial
   * sort; with no sort at all the grid sends no `sortColumn` and the server
   * applies this same default.
   */
  defaultSort?: { column: string; direction: 'asc' | 'desc' } | null;
  /** Largest page a normal read may ask for (`endRow - startRow`); the server answers 400 above it. */
  maxPageSize?: number;
  /** G-1: row cap of an `export=true` request. The grid asks for exactly this many rows. */
  maxExportRows?: number;
  /** False: the caller may not export this grid. */
  exportable?: boolean;
  lastModified?: string | null;
}

export interface SaveGridColumnAccessDto {
  gridId: string;
  columns: ColumnAccessItemDto[];
}

/** Was: a direct import of BackOffice's `gridColumnAccessService`. */
export interface ColumnAccessAdapter {
  getMine(gridId: string): Promise<ApiResult<GridColumnAccessResponseDto | null>>;
  saveMine(dto: SaveGridColumnAccessDto): Promise<ApiResult<boolean>>;
  resetMine(gridId: string): Promise<ApiResult<boolean>>;
  getMineVersion(gridId: string): Promise<ApiResult<string | null>>;
}

export interface ColumnSettingDto {
  field: string;
  visible: boolean;
  width: number;
  aggregateType?: string;
  pinned?: boolean;
}

export interface GridSettingsResponseDto {
  gridId: string;
  columns: ColumnSettingDto[];
  lastModified: string;
}

export interface SaveGridSettingsDto {
  gridId: string;
  columns: ColumnSettingDto[];
}

/**
 * Was: a direct import of BackOffice's `gridSettingsService`.
 *
 * Kept as a separate port from `ColumnAccessAdapter` for compatibility; the
 * host implements both against the same `/api/grid-column-access` endpoints.
 *
 * G-11: `useGridSettings` now LOADS and SAVES through `columnAccess` (the
 * shape that carries `sortOrder` and `isPinned`), because this shim's
 * `visible`/`pinned` shape has no field for the column order. This adapter is
 * still used for `deleteGridSettings` (reset to defaults) and
 * `deleteAllGridSettings`.
 */
export interface GridSettingsAdapter {
  getGridSettings(gridId: string): Promise<ApiResult<GridSettingsResponseDto | null>>;
  saveGridSettings(settings: SaveGridSettingsDto): Promise<ApiResult<boolean>>;
  deleteGridSettings(gridId: string): Promise<ApiResult<boolean>>;
  deleteAllGridSettings(): Promise<ApiResult<boolean>>;
}

// ------------------------------------------------------------- optional

export interface SavedFilter {
  id: string;
  name: string;
  filters: unknown;
  isShared: boolean;
}

export interface SavedFiltersAdapter {
  list(gridId: string): Promise<SavedFilter[]>;
  save(gridId: string, name: string, filters: unknown, isShared: boolean): Promise<SavedFilter>;
  remove(gridId: string, id: string): Promise<void>;
}

export interface PrintJob {
  documentType: string;
  contentType: 'pdf' | 'html';
  payload: ArrayBuffer | string;
  jobName: string;
}

export interface PrintAgentOutcome {
  /** False means no agent handled this; the caller falls back to the browser. */
  agentUsed: boolean;
  result?: { success: boolean };
  error?: string;
}

/**
 * Was: `printViaAgent`, `printAgentClient` and `printerMappings` — BackOffice's
 * bridge to a local hardware print agent.
 *
 * Optional in full: a host that omits it gets browser printing everywhere,
 * which is what a clinic without a paired print agent needs. The method shapes
 * mirror the originals so the ported export modal needs no rewrite.
 */
export interface PrintAdapter {
  /** `isPaired` false means the agent is installed but not connected. */
  health(): Promise<{ isPaired: boolean }>;
  listPrinters(): Promise<Array<{ name: string }>>;
  /** The printer mapped to a document type, or null for "use the browser dialog". */
  getMapping(documentType: string): string | null;
  print(job: PrintJob): Promise<PrintAgentOutcome>;
}

export interface I18nAdapter {
  t(key: string, vars?: Record<string, unknown>): string;
}

export type ToastType = 'success' | 'error' | 'warning' | 'info';

/** H-4: every notification the grid raises goes through this. */
export interface ToastAdapter {
  show(message: string, type: ToastType): void;
}

export interface TelemetryAdapter {
  event(name: string, props?: Record<string, unknown>): void;
}

export interface GridAdapters {
  http: HttpAdapter;
  auth: AuthAdapter;
  columnAccess: ColumnAccessAdapter;
  gridSettings: GridSettingsAdapter;
  i18n: I18nAdapter;
  /**
   * H-4: the grid raises every notification here. Should a host leave it out
   * (a partial adapter object), the grid falls back to its own small toast.
   */
  toast: ToastAdapter;
  /**
   * Was: direct `exportToPDF` / `exportToCSV` imports from gridUtils. Optional —
   * without them the grid's built-in export buttons do nothing, and the grid
   * carries no PDF or spreadsheet dependency of its own.
   */
  exporters?: GridExporters;
  savedFilters?: SavedFiltersAdapter;
  print?: PrintAdapter;
  telemetry?: TelemetryAdapter;
  /**
   * How dates, times and numbers are written — the clinic's settings (currency,
   * date format), not the browser's locale. Optional: without it the grid
   * formats as the port always did.
   */
  format?: GridFormat;
  /** The host's date input, for the header search row's date filters. */
  DateInput?: GridDateInput;
}
