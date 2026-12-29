import {
  create as createAxios,
  isAxiosError,
  isCancel,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import { t } from '@/i18n';
import type { SessionDto } from '@/types/auth';
import { ErrorCode, type ApiEnvelope, type ApiErrorBody } from '@/types/envelope';
import { API } from './endpoints';

/**
 * The API client.
 *
 * One configured axios instance for the whole app — and the same one the grid
 * receives through its HTTP adapter, so the grid inherits the bearer header, the
 * refresh handling and the error mapping instead of keeping a second, subtly
 * different HTTP stack.
 *
 * Auth model (docs/01 §5): the access token lives in this module's memory only;
 * the refresh token is an HttpOnly cookie scoped to `/api/auth` that no script
 * can read. A page reload therefore always goes through `POST /auth/refresh`.
 */

declare module 'axios' {
  // The type parameter must match axios' own declaration of the interface.
  interface AxiosRequestConfig<D = any> {
    /** Set on the one retry after a refresh, so a second 401 cannot loop. */
    medicoreRetried?: boolean;
  }
}

export const API_BASE_URL = '/api';
export const REQUEST_TIMEOUT_MS = 30_000;
/** Web Locks name that serialises refreshes across every tab of this origin. */
export const REFRESH_LOCK_NAME = 'medicore-auth-refresh';

/** Client-side code for a request aborted by its own AbortSignal. Not a failure worth showing. */
export const CANCELLED = 'CANCELLED';

/** A failure, as the API described it — or as the client did, when there was no envelope. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly code: string;
  readonly statusCode: number;
  readonly fields?: Record<string, string[]>;
  readonly traceId?: string;
  readonly meta?: Record<string, unknown>;

  constructor(init: {
    code: string;
    statusCode: number;
    message: string;
    fields?: Record<string, string[]> | null;
    traceId?: string | null;
    meta?: Record<string, unknown> | null;
  }) {
    super(init.message);
    this.code = init.code;
    this.statusCode = init.statusCode;
    if (init.fields && Object.keys(init.fields).length > 0) this.fields = init.fields;
    if (init.traceId) this.traceId = init.traceId;
    if (init.meta && Object.keys(init.meta).length > 0) this.meta = init.meta;
    if (init.code === CANCELLED) {
      // So `axios.isCancel(error)` still recognises a request the caller aborted.
      Object.defineProperty(this, '__CANCEL__', { value: true });
    }
  }

  /** The caller aborted the request (a query unmounted, a newer search superseded it). */
  get cancelled(): boolean {
    return this.code === CANCELLED;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/* ── Token and session hooks ────────────────────────────────────────────── */

let accessToken: string | null = null;
let unauthenticatedHandler: (() => void) | null = null;
let sessionHandler: ((session: SessionDto) => void) | null = null;
let passwordChangeRequiredHandler: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Called when a refresh fails: the session is gone and the user must sign in again. */
export function setUnauthenticatedHandler(handler: (() => void) | null): void {
  unauthenticatedHandler = handler;
}

/** Called with every session a refresh returns — permissions may have changed since the last one. */
export function setSessionHandler(handler: ((session: SessionDto) => void) | null): void {
  sessionHandler = handler;
}

/**
 * Called when the API refuses a request with 403 PASSWORD_CHANGE_REQUIRED: the
 * user's password must be changed before anything else works (the session
 * sends them to the change-password form).
 */
export function setPasswordChangeRequiredHandler(handler: (() => void) | null): void {
  passwordChangeRequiredHandler = handler;
}

/* ── The instances ──────────────────────────────────────────────────────── */

/** Requests go to the same origin; Vite proxies `/api` to the API in development. */
export const http: AxiosInstance = createAxios({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
  // `ids=1&ids=2`, not axios' default `ids[]=1` — what ASP.NET Core binds to an array.
  paramsSerializer: { indexes: null },
});

/**
 * The refresh call's own instance: no interceptors, so a failing refresh can
 * never re-enter the 401 handling that asked for it.
 */
const refreshClient: AxiosInstance = createAxios({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
});

http.interceptors.request.use((config) => {
  // Always the CURRENT token — a retry after a refresh must not resend the old one.
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  else config.headers.delete('Authorization');
  return config;
});

http.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!isAxiosError(error)) throw toApiError(error);
    await decodeBlobEnvelope(error.response);
    const config = error.config;
    const envelope = readEnvelope(error.response?.data);

    if (
      error.response?.status === 401 &&
      envelope?.errors?.code === ErrorCode.Unauthorized &&
      config &&
      !config.medicoreRetried &&
      !isAuthEndpoint(config.url)
    ) {
      const session = await refreshSession();
      if (session) return http.request({ ...config, medicoreRetried: true });
      unauthenticatedHandler?.();
    }

    if (
      error.response?.status === 403 &&
      envelope?.errors?.code === ErrorCode.PasswordChangeRequired
    ) {
      passwordChangeRequiredHandler?.();
    }

    throw toApiError(error);
  },
);

/* ── Refresh: single-flight in the tab, serialised across tabs ──────────── */

let refreshInFlight: Promise<SessionDto | null> | null = null;

/**
 * Exchanges the refresh cookie for a new session, or resolves `null` when the
 * session is gone.
 *
 * EVERY refresh goes through here — the 401 handler and the app's bootstrap
 * alike. The server rotates the cookie on each use and treats a consumed token
 * presented again as a replay, revoking the whole family. So:
 *
 *  - within the tab, concurrent callers share one request (a dashboard firing
 *    six requests on an expired token must refresh once, not six times; React's
 *    development double-effect must not refresh twice on load);
 *  - across tabs, refreshes queue on a Web Lock. Once this tab holds the lock it
 *    still calls refresh even if another tab refreshed a moment ago: that tab's
 *    rotation replaced the cookie in the shared jar, so this call presents the
 *    NEW cookie and succeeds. What the lock prevents is two tabs presenting the
 *    same cookie at once.
 *
 * Without Web Locks (an insecure context, an old browser) it degrades to the
 * in-tab single flight.
 */
export function refreshSession(): Promise<SessionDto | null> {
  refreshInFlight ??= refreshAcrossTabs().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function refreshAcrossTabs(): Promise<SessionDto | null> {
  const locks = lockManager();
  if (!locks) return requestRefresh();
  try {
    return await locks.request(REFRESH_LOCK_NAME, { mode: 'exclusive' }, () => requestRefresh());
  } catch {
    // The lock itself failed (a sandboxed frame, a browser quirk) — requestRefresh
    // never rejects — so fall back to refreshing without it.
    return requestRefresh();
  }
}

function lockManager(): LockManager | null {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

let refreshUnreachable = false;

/**
 * Whether the last refresh failed for want of a server rather than of a session — an offline
 * page, which signs in again.
 */
export function lastRefreshUnreachable(): boolean {
  return refreshUnreachable;
}

async function requestRefresh(): Promise<SessionDto | null> {
  try {
    const { data } = await refreshClient.post<ApiEnvelope<SessionDto>>(API.AUTH.REFRESH);
    refreshUnreachable = false;
    if (!data?.isSuccess || !data.response?.accessToken) return null;
    setAccessToken(data.response.accessToken);
    sessionHandler?.(data.response);
    return data.response;
  } catch (error) {
    const mapped = toApiError(error);
    refreshUnreachable = mapped.code === ErrorCode.Network && !mapped.cancelled;
    return null;
  }
}

/* ── Envelope helpers ───────────────────────────────────────────────────── */

/**
 * Unwraps the envelope: callers get the payload or an ApiError — no feature ever
 * reads `isSuccess`, so the envelope stays an API detail. A `204` yields `undefined`.
 */
export async function apiGet<T>(
  url: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  return unwrap<T>(await http.get<ApiEnvelope<T> | ''>(url, { params, signal }));
}

/** The per-request options a caller may need: query params, a longer timeout, upload progress. */
export type ApiRequestConfig = Pick<
  AxiosRequestConfig,
  'params' | 'timeout' | 'signal' | 'onUploadProgress'
>;

export async function apiPost<T>(
  url: string,
  body?: unknown,
  config?: ApiRequestConfig,
): Promise<T> {
  // A FormData body goes out as multipart with the browser's boundary: axios
  // leaves its Content-Type alone.
  return unwrap<T>(await http.post<ApiEnvelope<T> | ''>(url, body, config));
}

export async function apiPut<T>(
  url: string,
  body?: unknown,
  config?: ApiRequestConfig,
): Promise<T> {
  return unwrap<T>(await http.put<ApiEnvelope<T> | ''>(url, body, config));
}

export async function apiDelete<T = void>(url: string): Promise<T> {
  return unwrap<T>(await http.delete<ApiEnvelope<T> | ''>(url));
}

/** The payload of an enveloped response, or the ApiError it carries — for the admin portal's own client too. */
export function unwrap<T>(response: AxiosResponse<ApiEnvelope<T> | ''>): T {
  const envelope = readEnvelope(response.data);
  if (!envelope) {
    if (response.status === 204 || response.data === '' || response.data == null)
      return undefined as T;
    throw new ApiError({
      code: ErrorCode.Network,
      statusCode: response.status,
      message: t('errors.unexpectedResponse', { status: response.status }),
    });
  }
  if (!envelope.isSuccess) throw fromEnvelope(envelope, response.status);
  return envelope.response as T;
}

/**
 * A failed `responseType: 'blob'` request — a file download — still carries the
 * JSON envelope, as a Blob. Read it back, so a refused download is reported
 * (and refreshed on 401) like every other request.
 */
export async function decodeBlobEnvelope(response: AxiosResponse | undefined): Promise<void> {
  const data: unknown = response?.data;
  if (!response || typeof Blob === 'undefined' || !(data instanceof Blob)) return;
  if (!/json/i.test(data.type)) return;
  try {
    response.data = JSON.parse(await data.text()) as unknown;
  } catch {
    /* Not JSON after all: left as it was. */
  }
}

function readEnvelope(data: unknown): ApiEnvelope<unknown> | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as Partial<ApiEnvelope<unknown>>;
  return typeof candidate.isSuccess === 'boolean' ? (candidate as ApiEnvelope<unknown>) : null;
}

function fromEnvelope(envelope: ApiEnvelope<unknown>, httpStatus: number | undefined): ApiError {
  const errors: ApiErrorBody | null = envelope.errors;
  const statusCode = envelope.statusCode || httpStatus || 0;
  return new ApiError({
    code: errors?.code ?? 'UNKNOWN',
    statusCode,
    message: envelope.message || t('errors.httpStatus', { status: statusCode }),
    fields: errors?.fields ?? null,
    traceId: errors?.traceId ?? null,
    meta: errors?.meta ?? null,
  });
}

/** Anything thrown by a request, as an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  if (isCancel(error)) {
    return new ApiError({ code: CANCELLED, statusCode: 0, message: t('errors.cancelled') });
  }

  if (isAxiosError(error)) {
    const envelope = readEnvelope(error.response?.data);
    if (envelope) return fromEnvelope(envelope, error.response?.status);

    const status = error.response?.status ?? 0;
    const timedOut = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || status === 504;
    // A proxy or gateway answering 502/503 for the API means the API is not there.
    const unreachable = !error.response || status === 502 || status === 503;
    return new ApiError({
      code: ErrorCode.Network,
      statusCode: status,
      message: timedOut
        ? t('errors.timeout')
        : unreachable
          ? t('errors.network')
          : t('errors.unexpectedResponse', { status }),
    });
  }

  return new ApiError({
    code: ErrorCode.Network,
    statusCode: 0,
    message: error instanceof Error && error.message ? error.message : t('errors.generic'),
  });
}

/** `/auth/*` answers its own 401s (bad password, expired session) — never refresh-and-retry them. */
function isAuthEndpoint(url: string | undefined): boolean {
  if (!url) return false;
  const path = (url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '').split(/[?#]/)[0] ?? '').replace(
    /^\/+/,
    '/',
  );
  const relative = path.startsWith(`${API_BASE_URL}/`) ? path.slice(API_BASE_URL.length) : path;
  return /^\/?auth\//.test(relative);
}

/** The user-facing text for any caught error. */
export function errorMessage(error: unknown): string {
  return toApiError(error).message;
}
