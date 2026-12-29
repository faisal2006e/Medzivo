/**
 * What may be logged about a failed export. An HTTP client error (axios)
 * carries the request config — headers, bearer token and all — so the raw
 * error object is never logged (H-1).
 */
export function describeError(error: unknown): { message: string; status?: number; code?: string } {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; response?: { status?: unknown } };
  return {
    message: typeof e.message === 'string' ? e.message : String(error),
    ...(typeof e.response?.status === 'number' ? { status: e.response.status } : {}),
    ...(typeof e.code === 'string' ? { code: e.code } : {}),
  };
}
