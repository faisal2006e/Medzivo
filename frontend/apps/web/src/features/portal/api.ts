import { create as createAxios } from 'axios';
import { API_BASE_URL, REQUEST_TIMEOUT_MS, toApiError, unwrap } from '@/api/client';
import type { ApiEnvelope } from '@/types/envelope';

/**
 * The patients' own client. It carries only the portal's HttpOnly cookie: never a staff token, and a
 * refused request never asks for the staff session to be renewed.
 */
const http = createAxios({ baseURL: API_BASE_URL, withCredentials: true, timeout: REQUEST_TIMEOUT_MS });

async function send<T>(method: 'get' | 'post' | 'put', url: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  try {
    return unwrap<T>(await http.request<ApiEnvelope<T> | ''>({ method, url, data, ...(signal ? { signal } : {}) }));
  } catch (error) {
    throw toApiError(error);
  }
}

export const portalGet = <T>(url: string, signal?: AbortSignal) => send<T>('get', url, undefined, signal);
export const portalPost = <T = void>(url: string, body?: unknown) => send<T>('post', url, body);
export const portalPut = <T>(url: string, body: unknown) => send<T>('put', url, body);
