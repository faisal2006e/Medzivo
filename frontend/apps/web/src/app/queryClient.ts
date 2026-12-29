import { QueryClient } from '@tanstack/react-query';
import { toApiError } from '@/api/client';

/**
 * Server state defaults.
 *
 * A 4xx is never retried: it will fail identically, and three attempts turn one
 * audit entry into three. Network failures and 5xx get two more tries. Lists
 * are served by the grid (its own fetching), so Query mostly holds records and
 * lookups — thirty seconds of freshness stops a tab switch refetching them.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  const apiError = toApiError(error);
  if (apiError.cancelled) return false;
  if (apiError.statusCode >= 400 && apiError.statusCode < 500) return false;
  return failureCount < 2;
}

/**
 * `networkMode: 'always'`: a query or mutation runs even when the browser says it is offline, and
 * fails fast — the computer then answers from its own copy (docs/22 §3) instead of waiting, paused,
 * for a connection that the browser's flag may never report.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetry,
        refetchOnWindowFocus: false,
        networkMode: 'always',
      },
      mutations: {
        retry: false,
        networkMode: 'always',
      },
    },
  });
}
