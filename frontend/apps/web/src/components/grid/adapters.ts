import type {
  ApiResult,
  ColumnAccessAdapter,
  ColumnAccessItemDto,
  ColumnSettingDto as GridColumnSettingDto,
  GridAdapters,
  GridColumnAccessResponseDto,
  GridSettingsAdapter,
  GridSettingsResponseDto,
  HttpAdapter,
  HttpRequestConfig,
  HttpResponse,
  SaveGridColumnAccessDto,
  SaveGridSettingsDto,
} from '@medicore/data-grid';
import { apiDelete, apiGet, apiPut, getAccessToken, http, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { GridDateField } from '@/components/ui/DateField';
import type { ToastKind } from '@/components/ui/toast';
import type { ColumnSettingDto, GridVersionDto, SaveColumnSettingsRequest } from '@/types/grid';
import type { Formatter } from '@/utils/format';

/**
 * The host side of `@medicore/data-grid`'s adapter contract (docs/10 §1).
 *
 * This file is the entire seam between the ported grid and Medzivo: the package
 * knows nothing about endpoints, tokens or the business's formats — everything
 * app-specific enters here.
 */

export interface GridAdapterHost {
  toast: (message: string, kind: ToastKind) => void;
  t: (key: string, vars?: Record<string, unknown>) => string;
  /** A getter, not a value: a business that changes its formats must see every grid follow. */
  format: () => Formatter;
}

/* ── HTTP ─────────────────────────────────────────────────────────────────── */

/**
 * The grid's requests go through the app's axios instance, so they inherit the
 * bearer token, the single-flight refresh on 401 and the envelope mapping.
 *
 * `config.url` is relative to the client's baseURL (`/api`): a grid's `apiUrl`
 * is `/users`, never `/api/users`. The client owns the Authorization and
 * Content-Type headers, so the grid's copies are dropped — a header computed
 * before a refresh would otherwise resend the expired token.
 *
 * Failures reject with the client's ApiError, whose `message` is the server's
 * own (or a plain "cannot reach the server"), which is what the grid shows.
 */
export function createHttpAdapter(): HttpAdapter {
  return {
    async request<T>(config: HttpRequestConfig): Promise<HttpResponse<T>> {
      const headers: Record<string, string> = {};
      Object.entries(config.headers ?? {}).forEach(([name, value]) => {
        if (!/^(authorization|content-type)$/i.test(name)) headers[name] = value;
      });
      try {
        const response = await http.request<T>({
          method: config.method,
          url: config.url,
          params: config.params,
          data: config.data,
          headers,
          signal: config.signal,
        });
        return { data: response.data, status: response.status };
      } catch (error) {
        throw toApiError(error);
      }
    },
  };
}

/** The bearer header from the in-memory token, for code in the grid that asks for it directly. */
export function createAuthAdapter() {
  return {
    getHeaders(): Record<string, string> {
      const token = getAccessToken();
      return {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
    },
  };
}

/* ── Column access (the grid's settings store) ────────────────────────────── */

function ok<T>(response: T): ApiResult<T> {
  return { isSuccess: true, message: '', response };
}

function failure<T>(error: unknown): ApiResult<T> {
  return { isSuccess: false, message: toApiError(error).message, response: null };
}

/** A column-access item as the PUT body wants it: `null` means "inherit the default". */
export function toColumnSetting(item: ColumnAccessItemDto): ColumnSettingDto {
  return {
    field: item.field,
    allowedToView: item.allowedToView,
    width: item.width ?? null,
    sortOrder: item.sortOrder ?? null,
    aggregateType: item.aggregateType ?? null,
    isPinned: item.isPinned ?? null,
  };
}

/**
 * `/api/grid-column-access/me/*`. The server already merges the system default
 * with the user's overrides and leaves out every column the caller may not see
 * (G-2), and its response carries `defaultSort`, `maxPageSize`, `maxExportRows`,
 * `exportable` and per-column `dataType`/`filterable`/`sortable`/`exportable`/
 * `aggregate` — so it is passed straight through.
 */
export function createColumnAccessAdapter(): ColumnAccessAdapter {
  return {
    async getMine(gridId) {
      try {
        return ok(await apiGet<GridColumnAccessResponseDto>(API.GRID_COLUMN_ACCESS.MINE(gridId)));
      } catch (error) {
        return failure(error);
      }
    },

    async saveMine(dto: SaveGridColumnAccessDto) {
      try {
        const body: SaveColumnSettingsRequest = {
          gridId: dto.gridId,
          columns: dto.columns.map(toColumnSetting),
        };
        await apiPut(API.GRID_COLUMN_ACCESS.SAVE_MINE, body);
        return ok(true);
      } catch (error) {
        return failure<boolean>(error);
      }
    },

    async resetMine(gridId) {
      try {
        await apiDelete(API.GRID_COLUMN_ACCESS.MINE(gridId));
        return ok(true);
      } catch (error) {
        return failure<boolean>(error);
      }
    },

    async getMineVersion(gridId) {
      try {
        const data = await apiGet<GridVersionDto>(API.GRID_COLUMN_ACCESS.MINE_VERSION(gridId));
        return ok(data?.version ?? null);
      } catch (error) {
        return failure<string | null>(error);
      }
    },
  };
}

/** A column-access item in the older settings shape. */
function toSetting(item: ColumnAccessItemDto): GridColumnSettingDto {
  return {
    field: item.field,
    visible: item.allowedToView,
    // 0 means "no override"; callers check for a falsy width.
    width: item.width ?? 0,
    ...(item.aggregateType ? { aggregateType: item.aggregateType } : {}),
    ...(item.isPinned === null || item.isPinned === undefined ? {} : { pinned: item.isPinned }),
  };
}

/** The index in the saved list is the column order (G-11). */
function toAccessItem(setting: GridColumnSettingDto, index: number): ColumnAccessItemDto {
  return {
    field: setting.field,
    allowedToView: setting.visible,
    width: setting.width || null,
    aggregateType: setting.aggregateType ?? null,
    isPinned: setting.pinned ?? null,
    sortOrder: index,
    displayName: null,
  };
}

/**
 * The older `visible`/`pinned` settings shape, as a shim over the SAME
 * endpoints. Order and pinning persist (G-11): the index in the saved list is
 * sent as `sortOrder`, and `pinned` maps to `isPinned`.
 */
export function createGridSettingsAdapter(columnAccess: ColumnAccessAdapter): GridSettingsAdapter {
  return {
    async getGridSettings(gridId: string): Promise<ApiResult<GridSettingsResponseDto | null>> {
      const result = await columnAccess.getMine(gridId);
      if (!result.isSuccess || !result.response) {
        return { isSuccess: result.isSuccess, message: result.message, response: null };
      }
      return ok({
        gridId: result.response.gridId,
        columns: result.response.columns.map(toSetting),
        lastModified: result.response.lastModified ?? '',
      });
    },

    saveGridSettings(settings: SaveGridSettingsDto) {
      return columnAccess.saveMine({
        gridId: settings.gridId,
        columns: settings.columns.map(toAccessItem),
      });
    },

    deleteGridSettings(gridId: string) {
      return columnAccess.resetMine(gridId);
    },

    async deleteAllGridSettings() {
      // No endpoint resets every grid at once, and looping over the grids this
      // client happens to know would silently miss the rest. Said, not faked.
      return {
        isSuccess: false,
        message: 'Resetting every grid at once is not supported.',
        response: false,
      };
    },
  };
}

/* ── Everything together ──────────────────────────────────────────────────── */

export function createGridAdapters(host: GridAdapterHost): GridAdapters {
  const columnAccess = createColumnAccessAdapter();

  const exportFailed = (error: unknown) => host.toast(toApiError(error).message, 'error');

  return {
    http: createHttpAdapter(),
    auth: createAuthAdapter(),
    columnAccess,
    gridSettings: createGridSettingsAdapter(columnAccess),
    i18n: { t: host.t },
    toast: { show: (message, type) => host.toast(message, type) },

    /*
     * Loaded on demand, not just injected: a static import would put jsPDF and
     * SheetJS — most of the bundle — in front of every user, including the
     * receptionist who never exports anything.
     */
    exporters: {
      toPDF: (data, filename, columns, options) => {
        void import('@medicore/data-export/formats')
          .then((formats) =>
            formats.exportToPDF(data as never[], filename, columns as never, options as never),
          )
          .catch(exportFailed);
      },
      toCSV: (data, filename, columns) => {
        void import('@medicore/data-export/formats')
          .then((formats) => formats.exportToCSV(data as never[], filename, columns as never))
          .catch(exportFailed);
      },
    },

    format: {
      date: (value) => host.format().date(value),
      dateTime: (value) => host.format().dateTime(value),
      time: (value) => host.format().time(value),
      number: (value, options) => host.format().number(value, options),
      money: (value) => host.format().money(value),
      get datePattern() {
        return host.format().datePattern;
      },
      get weekStartsOn() {
        return host.format().settings.weekStartsOn;
      },
    },
    DateInput: GridDateField,
    // `print` is absent until the Print Agent lands (Phase 4): the grid prints through the browser.
  };
}
