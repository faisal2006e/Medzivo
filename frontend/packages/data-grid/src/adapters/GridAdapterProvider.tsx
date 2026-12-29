import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { GridAdapters } from './types';
import { createColumnAccessStore, type ColumnAccessStore } from '../access/columnAccessStore';

interface GridAdapterContextValue {
  adapters: GridAdapters;
  columnAccessStore: ColumnAccessStore;
}

const GridAdapterContext = createContext<GridAdapterContextValue | null>(null);

/**
 * Module-level mirror of the provided adapters.
 *
 * The grid's export registry is consumed by code that is a sibling of the grid
 * on the page — the Export button and the export modal, often rendered by the
 * page itself — with no common React provider between them. That is the same
 * reason `gridExportRegistry` is a module-level map rather than a context, and
 * the same reasoning applies here.
 *
 * The context remains the source of truth for components; this is the escape
 * hatch for the few non-React call sites.
 */
let moduleAdapters: GridAdapters | null = null;
let moduleStore: ColumnAccessStore | null = null;

export interface GridAdapterProviderProps {
  adapters: GridAdapters;
  children: React.ReactNode;
}

/**
 * Supplies the host's adapters to every grid below it.
 *
 * It also owns this session's column-access cache (see `ColumnAccessStore`):
 * remount the provider when the signed-in user changes — `key={userId}` — and
 * the cache goes with it.
 */
export function GridAdapterProvider({ adapters, children }: GridAdapterProviderProps) {
  // One cache per provider MOUNT: a remount starts empty. A host that
  // re-creates its adapters object keeps the cache (and its in-flight
  // requests): the store is re-pointed in a layout effect, which runs before
  // any child's passive effect of the same commit — and the grids only fetch
  // from passive effects.
  const [store] = useState(() => createColumnAccessStore(adapters.columnAccess));
  useLayoutEffect(() => {
    store.setAdapter(adapters.columnAccess);
  }, [store, adapters]);

  useEffect(() => {
    moduleAdapters = adapters;
    moduleStore = store;
    return () => {
      // Guarded so a remount that re-registers before the old instance cleans
      // up cannot drop the live adapters.
      if (moduleAdapters === adapters) moduleAdapters = null;
      if (moduleStore === store) moduleStore = null;
    };
  }, [adapters, store]);

  // Set synchronously as well: a child may call getGridAdapters() during its
  // first render, before the effect above has run. Intentional module state —
  // the whole point of the mirror (see its comment).
  // oxlint-disable-next-line react/globals
  moduleAdapters = adapters;
  // oxlint-disable-next-line react/globals
  moduleStore = store;

  const value = useMemo(() => ({ adapters, columnAccessStore: store }), [adapters, store]);
  return <GridAdapterContext.Provider value={value}>{children}</GridAdapterContext.Provider>;
}

export function useGridAdapters(): GridAdapters {
  const context = useContext(GridAdapterContext);
  if (!context) {
    throw new Error(
      'No GridAdapterProvider found. Wrap the application in <GridAdapterProvider adapters={…}>.',
    );
  }
  return context.adapters;
}

/** For non-React call sites. Throws rather than degrading silently. */
export function getGridAdapters(): GridAdapters {
  if (!moduleAdapters) {
    throw new Error(
      'Grid adapters have not been provided. Render <GridAdapterProvider> above any grid.',
    );
  }
  return moduleAdapters;
}

export function tryGetGridAdapters(): GridAdapters | null {
  return moduleAdapters;
}

/** The session's column-access store, from context. */
export function useColumnAccessStore(): ColumnAccessStore {
  const context = useContext(GridAdapterContext);
  if (context) return context.columnAccessStore;
  return getColumnAccessStore();
}

/** The session's column-access store, for non-React call sites. */
export function getColumnAccessStore(): ColumnAccessStore {
  if (moduleStore) return moduleStore;
  // No provider mounted yet: a store bound to whatever adapters appear later.
  // Throws on first use if there are none, exactly like getGridAdapters().
  moduleStore = createColumnAccessStore(() => getGridAdapters().columnAccess);
  return moduleStore;
}
