import React from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { vi, type Mock } from 'vitest';
import { GridAdapterProvider } from '../adapters/GridAdapterProvider';
import type {
  ColumnAccessItemDto,
  GridAdapters,
  GridColumnAccessResponseDto,
  HttpRequestConfig,
} from '../adapters/types';

/** A grid page response in the MediCore envelope. */
export function envelope(
  rows: Record<string, unknown>[],
  extra: { recordsFiltered?: number; totalRecords?: number } = {},
) {
  return {
    data: {
      isSuccess: true,
      statusCode: 200,
      message: '',
      response: {
        data: rows,
        totalRecords: extra.totalRecords ?? rows.length,
        recordsFiltered: extra.recordsFiltered ?? rows.length,
      },
    },
    status: 200,
  };
}

/** A column-access response item the caller may see. */
export const listed = (field: string, extra: Partial<ColumnAccessItemDto> = {}): ColumnAccessItemDto => ({
  field,
  allowedToView: true,
  ...extra,
});

export interface FakeAdapters {
  adapters: GridAdapters;
  http: Mock<(config: HttpRequestConfig) => Promise<any>>;
  getMine: Mock<(gridId: string) => Promise<any>>;
  saveMine: Mock<(dto: any) => Promise<any>>;
  resetMine: Mock<(gridId: string) => Promise<any>>;
  toast: Mock<(message: string, type: string) => void>;
}

/**
 * Adapters whose every call is a `vi.fn`. `http.request` answers with `rows`
 * by default; `access` is what `/grid-column-access/me/{gridId}` returns
 * (null → a failed load).
 */
export function createFakeAdapters(
  options: {
    rows?: Record<string, unknown>[];
    access?: Partial<GridColumnAccessResponseDto> | null;
    withToast?: boolean;
  } = {},
): FakeAdapters {
  const rows = options.rows ?? [];
  const ok = { isSuccess: true, message: '', response: true };
  const http = vi.fn<(config: HttpRequestConfig) => Promise<any>>(async () => envelope(rows));
  const getMine = vi.fn<(gridId: string) => Promise<any>>(async (gridId) =>
    options.access === null
      ? { isSuccess: false, message: 'access failed', response: null }
      : {
          isSuccess: true,
          message: '',
          response: { gridId, columns: [], ...options.access },
        },
  );
  const saveMine = vi.fn<(dto: any) => Promise<any>>(async () => ok);
  const resetMine = vi.fn<(gridId: string) => Promise<any>>(async () => ok);
  const toast = vi.fn<(message: string, type: string) => void>();

  const adapters: GridAdapters = {
    http: { request: http as any },
    auth: { getHeaders: () => ({ Authorization: 'Bearer secret-token' }) },
    columnAccess: {
      getMine: getMine as any,
      saveMine: saveMine as any,
      resetMine: resetMine as any,
      getMineVersion: vi.fn<(gridId: string) => Promise<any>>(async () => ({ isSuccess: true, message: '', response: 'v1' })),
    },
    gridSettings: {
      getGridSettings: vi.fn<(gridId: string) => Promise<any>>(async () => ({ isSuccess: false, message: '', response: null })),
      saveGridSettings: vi.fn<(settings: any) => Promise<any>>(async () => ok),
      deleteGridSettings: resetMine as any,
      deleteAllGridSettings: vi.fn<() => Promise<any>>(async () => ok),
    },
    i18n: { t: (key: string) => key },
    toast: options.withToast === false ? (undefined as any) : { show: toast },
  };
  return { adapters, http, getMine, saveMine, resetMine, toast };
}

export function renderWithAdapters(ui: React.ReactElement, adapters: GridAdapters): RenderResult {
  return render(<GridAdapterProvider adapters={adapters}>{ui}</GridAdapterProvider>);
}

/** The params of the n-th http request (0-based). */
export const requestParams = (http: FakeAdapters['http'], n: number): Record<string, any> =>
  (http.mock.calls[n]?.[0]?.params ?? {}) as Record<string, any>;

/** A promise with its resolve exposed, for requests that must stay in flight. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
