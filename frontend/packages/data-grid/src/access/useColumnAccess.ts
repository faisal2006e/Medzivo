import { useCallback, useEffect, useState } from 'react';
import type { GridColumnAccessResponseDto } from '../adapters/types';
import { useColumnAccessStore } from '../adapters/GridAdapterProvider';
import { GRID_SETTINGS_RESET_EVENT, type GridSettingsResetDetail } from '../settings/gridSettingsEvents';

export type ColumnAccessStatus = 'idle' | 'loading' | 'loaded' | 'failed';

export interface ColumnAccessState {
  response: GridColumnAccessResponseDto | null;
  status: ColumnAccessStatus;
  /** Re-fetch (the error state's "Try again" calls this after a failed load). */
  reload: () => void;
}

/**
 * The column-access response of `gridId` (none when `gridId` is undefined).
 *
 * Seeds from the session store so a remount renders at once, revalidates on
 * mount, follows every newer response in the store, and re-fetches on the
 * shared reset event (a user reset or a server-side version bump).
 */
export function useColumnAccess(gridId: string | undefined): ColumnAccessState {
  const store = useColumnAccessStore();
  const [state, setState] = useState<{ gridId: string | undefined; response: GridColumnAccessResponseDto | null; status: ColumnAccessStatus }>(() => {
    const cached = gridId ? store.peek(gridId) : undefined;
    return { gridId, response: cached ?? null, status: !gridId ? 'idle' : cached ? 'loaded' : 'loading' };
  });

  // A different grid id is a different grid: reset synchronously during render
  // so no frame ever pairs one grid's columns with another's rules.
  let current = state;
  if (state.gridId !== gridId) {
    const cached = gridId ? store.peek(gridId) : undefined;
    current = { gridId, response: cached ?? null, status: !gridId ? 'idle' : cached ? 'loaded' : 'loading' };
    setState(current);
  }

  const run = useCallback(
    (token?: unknown) => {
      if (!gridId) return;
      store.load(gridId, token).then((result) => {
        setState((prev) => {
          if (prev.gridId !== gridId) return prev;
          if (result.isSuccess && result.response) return { gridId, response: result.response, status: 'loaded' };
          // A failed revalidation keeps the last good response.
          return prev.response ? prev : { gridId, response: null, status: 'failed' };
        });
      });
    },
    [gridId, store],
  );

  useEffect(() => {
    if (!gridId) return;
    const unsubscribe = store.subscribe(gridId, (response) => {
      setState((prev) => (prev.gridId === gridId ? { gridId, response, status: 'loaded' } : prev));
    });
    run();
    return unsubscribe;
  }, [gridId, store, run]);

  useEffect(() => {
    if (!gridId) return;
    const onReset = (event: Event) => {
      const detail = (event as CustomEvent<GridSettingsResetDetail>).detail;
      if (!detail || detail.gridId !== gridId) return;
      run(event);
    };
    window.addEventListener(GRID_SETTINGS_RESET_EVENT, onReset);
    return () => window.removeEventListener(GRID_SETTINGS_RESET_EVENT, onReset);
  }, [gridId, run]);

  const reload = useCallback(() => {
    if (!gridId) return;
    setState((prev) => (prev.status === 'failed' ? { ...prev, status: 'loading' } : prev));
    run({});
  }, [gridId, run]);

  return { response: current.response, status: current.status, reload };
}
