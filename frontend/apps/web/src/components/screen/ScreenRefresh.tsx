import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * Refreshing one screen (a tab) without reloading the app: its grids fetch their rows again, and
 * its own queries are fetched again. Scoped to the tab — every open tab stays mounted, and a refresh
 * in one must not refetch another's form out from under its unsaved edits.
 */
interface ScreenRefreshValue {
  /** Changes on every refresh: the screen's grids pass it along, and fetch again when it does. */
  token: number;
  bump: () => void;
}

const ScreenRefreshContext = createContext<ScreenRefreshValue | null>(null);

/** One per tab (TabHost): the grids inside reload together when the screen is refreshed. */
export function ScreenRefreshProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState(0);
  const bump = useCallback(() => setToken((current) => current + 1), []);
  const value = useMemo(() => ({ token, bump }), [token, bump]);
  return <ScreenRefreshContext.Provider value={value}>{children}</ScreenRefreshContext.Provider>;
}

/** The screen's refresh token, for a grid to fetch again when it changes (0 outside a tab). */
export function useScreenRefreshToken(): number {
  return useContext(ScreenRefreshContext)?.token ?? 0;
}

/** Anything that can fetch its data again: a React Query result, or a function. */
export type Refetchable = { refetch: () => Promise<unknown> } | (() => Promise<unknown> | void);

/**
 * The Refresh button's action for a screen: reloads the grids in it and fetches `sources` again,
 * busy until the queries answer. `inScreen` is false outside a tab (a test, the admin portal), where
 * only the sources are fetched again.
 */
export function useScreenRefresh(...sources: (Refetchable | null | undefined)[]): {
  refresh: () => Promise<void>;
  refreshing: boolean;
  inScreen: boolean;
} {
  const context = useContext(ScreenRefreshContext);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      context?.bump();
      await Promise.allSettled(
        sources.map((source) =>
          !source ? undefined : typeof source === 'function' ? source() : source.refetch(),
        ),
      );
    } finally {
      setRefreshing(false);
    }
  };

  return { refresh, refreshing, inScreen: context !== null };
}
