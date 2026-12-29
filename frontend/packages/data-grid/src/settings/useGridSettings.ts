import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react"
import { getColumnAccessStore, getGridAdapters } from "../adapters/GridAdapterProvider"
import type { GridColumnAccessResponseDto } from "../adapters/types"
import { listedFieldSet } from "../access/columnAccess"
import { safeErrorSummary } from "../i18n/gridText"
import {
  GRID_SETTINGS_RESET_EVENT,
  type GridSettingsResetDetail,
} from "./gridSettingsEvents"
import {
  applyColumnUpdates,
  buildColumnAccessSave,
  isPersistableColumn,
  mergeAccessIntoColumns,
  settingsFingerprint,
  type AggregateType,
} from "./columnSettings"

export type { AggregateType }

// Interface for column settings that will be persisted
export interface ColumnSettings {
  field: string
  visible: boolean
  width: number
  aggregateType?: AggregateType
  /** Column frozen to the grid's left edge by the user. The grid reports it as `"left"`. */
  pinned?: boolean | "left"
}

// Interface for the complete grid settings
export interface GridSettings {
  columns: ColumnSettings[]
  lastModified: number
}

// Debounce delay for saving settings (ms)
const SAVE_DEBOUNCE_DELAY = 1000

const withDefaults = <T extends { width?: number; visible?: boolean }>(col: T): T => ({
  ...col,
  visible: col.visible !== false,
  width: col.width || 95,
})

/**
 * Loads, applies and persists a user's column settings for one grid — through
 * `adapters.columnAccess`, i.e. `/api/grid-column-access/me/{gridId}`.
 *
 * - G-2 (folded in here): a column the response does not list is permission-
 *   restricted and removed from `columns` — so from the grid, the column
 *   chooser and the export modal. A column the user hid is listed with
 *   `allowedToView: false` and stays, `visible: false`.
 * - G-11: the column ORDER (`sortOrder` = index) and PINNING (`isPinned`) are
 *   saved and restored along with visibility, width and the footer aggregate.
 *
 * @param gridId - Stable grid identifier (kebab-case, e.g. "products"). Persisted settings key on it.
 * @param defaultColumns - The grid's column definitions. MUST be a stable reference (module scope or memoised).
 */
export function useGridSettings<
  T extends { field: string; width?: number; visible?: boolean; pinned?: "left"; headerName?: string }
>(
  gridId: string,
  defaultColumns: T[]
) {
  // State for columns with settings applied. Defaults until the response lands.
  const [columns, setColumns] = useState<T[]>(() => defaultColumns.map(withDefaults))

  // State for column aggregates
  const [columnAggregates, setColumnAggregates] = useState<Map<string, AggregateType>>(new Map())

  // Loading state
  const [isLoading, setIsLoading] = useState(true)

  // The last column-access response (server metadata: defaultSort, maxExportRows…).
  const [access, setAccess] = useState<GridColumnAccessResponseDto | null>(null)

  // Track if settings have been loaded from API
  const settingsLoadedRef = useRef(false)

  // Debounce timer ref for saving
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Track the last saved settings to avoid unnecessary API calls
  const lastSavedSettingsRef = useRef<string>("")

  // Ref to hold save function to avoid stale closures in setTimeout
  const saveSettingsRef = useRef<((cols: T[], aggregates: Map<string, AggregateType>) => Promise<void>) | null>(null)

  // The fields the server listed last time (G-2), so a reset never brings a
  // restricted column back while the fresh response is on its way.
  const listedFieldsRef = useRef<Set<string> | null>(null)

  // Latest columns/aggregates, so the unmount flush below saves current values
  // (the load effect's cleanup closure would otherwise be stale). Updated after
  // every commit — before any unmount cleanup can read them.
  const latestColumnsRef = useRef<T[]>(columns)
  const latestAggregatesRef = useRef<Map<string, AggregateType>>(columnAggregates)
  useLayoutEffect(() => {
    latestColumnsRef.current = columns
    latestAggregatesRef.current = columnAggregates
  })

  // Load settings from API. `token` identifies a reset event so every
  // consumer of this grid shares one request for it.
  const loadSettings = useCallback(async (token?: unknown) => {
    try {
      setIsLoading(true)
      const result = await getColumnAccessStore().load(gridId, token)

      if (result.isSuccess && result.response) {
        const { columns: mergedColumns, aggregates } = mergeAccessIntoColumns(defaultColumns, result.response)
        listedFieldsRef.current = listedFieldSet(result.response)
        setAccess(result.response)
        setColumns(mergedColumns)
        setColumnAggregates(aggregates)
        // Store the initial settings hash in the same format we use for saving
        lastSavedSettingsRef.current = settingsFingerprint(mergedColumns, aggregates)
      } else {
        if (!result.isSuccess) {
          console.warn(`Failed to load grid settings for ${gridId}:`, result.message)
        }
        // No settings: use the definitions.
        setColumns(defaultColumns.map(withDefaults))
        setColumnAggregates(new Map())
        lastSavedSettingsRef.current = ""
      }
      settingsLoadedRef.current = true
    } catch (error) {
      // H-1: a summary, never the raw error (an HTTP client error carries the request headers).
      console.warn(`Failed to load grid settings for ${gridId}:`, safeErrorSummary(error))
      // On error, use defaults
      setColumns(defaultColumns.map(withDefaults))
      setColumnAggregates(new Map())
      settingsLoadedRef.current = true
    } finally {
      setIsLoading(false)
    }
  }, [gridId, defaultColumns])

  // Save settings to API (direct call, not memoized to avoid stale closures)
  const saveSettingsToApi = async (cols: T[], aggregates: Map<string, AggregateType>) => {
    // G-11: the payload carries sortOrder (the index) and isPinned.
    const payload = buildColumnAccessSave(gridId, cols, aggregates)
    const settingsHash = JSON.stringify(payload.columns)

    if (settingsHash === lastSavedSettingsRef.current) {
      return // No changes, skip save
    }

    try {
      const result = await getGridAdapters().columnAccess.saveMine(payload)

      if (result.isSuccess) {
        lastSavedSettingsRef.current = settingsHash
      } else {
        console.warn(`Failed to save grid settings for ${gridId}:`, result.message)
      }
    } catch (error) {
      console.warn(`Error saving grid settings for ${gridId}:`, safeErrorSummary(error))
    }
  }

  // Store the save function in a ref to always have latest version
  useLayoutEffect(() => {
    saveSettingsRef.current = saveSettingsToApi
  })

  // Debounced save function - uses ref to avoid stale closure
  const debouncedSave = useCallback((cols: T[], aggregates: Map<string, AggregateType>) => {
    // Clear any existing timer
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
    }

    // Set new timer - use ref to get latest save function
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      if (saveSettingsRef.current) {
        saveSettingsRef.current(cols, aggregates)
      }
    }, SAVE_DEBOUNCE_DELAY)
  }, []) // No dependencies needed since we use ref

  // Load settings on mount
  useEffect(() => {
    loadSettings()

    // On unmount, FLUSH any pending debounced save instead of dropping it — a
    // column change made just before the grid unmounts (tab switch/close, page
    // refresh) would otherwise be lost. saveSettingsToApi is a no-op if nothing
    // actually changed (hash guard), so flushing is always safe.
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        if (settingsLoadedRef.current && saveSettingsRef.current) {
          saveSettingsRef.current(latestColumnsRef.current, latestAggregatesRef.current)
        }
      }
    }
  }, [loadSettings])

  // Listen for the in-grid "Reset to Default" event (dispatched by the grid
  // after the user confirms a reset) and for the visibility-change refresh
  // event. Both re-pull the effective settings so the UI snaps to the current
  // server state without a page reload.
  useEffect(() => {
    const handleReset = (e: Event) => {
      const detail = (e as CustomEvent<GridSettingsResetDetail>).detail
      if (!detail || detail.gridId !== gridId) return
      // Clear the "last saved hash" so the next change definitely triggers a
      // save (otherwise stale-hash comparison can suppress legitimate writes
      // right after a reset).
      lastSavedSettingsRef.current = ""
      loadSettings(e)
    }
    window.addEventListener(GRID_SETTINGS_RESET_EVENT, handleReset)
    return () => window.removeEventListener(GRID_SETTINGS_RESET_EVENT, handleReset)
  }, [gridId, loadSettings])

  // ---------------------------------------------------------------------------
  // Refresh on tab return if effective settings changed server-side.
  //
  // Cache the server-side version. On document.visibilitychange (visible), call
  // the cheap version endpoint; if it differs from the cached value, dispatch
  // the unified reset event so the handler above re-pulls and the UI snaps.
  // Avoids polling while the tab is hidden; one HTTP round-trip per visibility
  // flip; coalesces concurrent checks.
  // ---------------------------------------------------------------------------

  const cachedVersionRef = useRef<string | null>(null)
  const versionCheckInFlightRef = useRef(false)

  // Seed the cached version once on mount.
  useEffect(() => {
    let cancelled = false
    const seedVersion = async () => {
      try {
        const result = await getGridAdapters().columnAccess.getMineVersion(gridId)
        if (cancelled) return
        if (result.isSuccess) {
          cachedVersionRef.current = result.response ?? null
        }
      } catch {
        // No version yet: the first visibility check will seed it.
      }
    }
    seedVersion()
    return () => { cancelled = true }
  }, [gridId])

  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== "visible") return
      if (versionCheckInFlightRef.current) return
      versionCheckInFlightRef.current = true
      try {
        const result = await getGridAdapters().columnAccess.getMineVersion(gridId)
        if (!result.isSuccess) return
        const serverVersion = result.response ?? null
        if (serverVersion === cachedVersionRef.current) return
        // Server-side changed while we were away — update cache then trigger
        // the same handler the user-reset path uses, so behaviour stays uniform.
        cachedVersionRef.current = serverVersion
        const detail: GridSettingsResetDetail = { gridId, reason: "version-bump" }
        window.dispatchEvent(new CustomEvent(GRID_SETTINGS_RESET_EVENT, { detail }))
      } catch {
        // A failed check changes nothing; the next one will retry.
      } finally {
        versionCheckInFlightRef.current = false
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange)
  }, [gridId])

  // Save settings whenever columns or aggregates change (after initial load)
  useEffect(() => {
    if (settingsLoadedRef.current) {
      debouncedSave(columns, columnAggregates)
    }
  }, [columns, columnAggregates, debouncedSave])

  // Update column visibility
  const updateColumnVisibility = useCallback((field: string, visible: boolean) => {
    setColumns(prev =>
      prev.map(col =>
        col.field === field ? { ...col, visible } : col
      )
    )
  }, [])

  // Update column width
  const updateColumnWidth = useCallback((field: string, width: number) => {
    setColumns(prev =>
      prev.map(col =>
        col.field === field ? { ...col, width } : col
      )
    )
  }, [])

  /**
   * Update several columns at once — wired to the grid's `onColumnsChange`,
   * which reports the grid's full column list after a reorder, pin, resize or
   * visibility change. G-11: the list's ORDER and each column's `pinned` are
   * applied as well as visibility and width.
   */
  const updateColumns = useCallback((updates: Partial<ColumnSettings>[]) => {
    setColumns(prev => applyColumnUpdates(prev, updates as any))
  }, [])

  // Update column aggregate - saves immediately without debounce
  const updateColumnAggregate = useCallback((field: string, aggregateType: AggregateType) => {
    // Create new aggregates map
    const newAggregates = new Map(columnAggregates)
    if (aggregateType === "none") {
      newAggregates.delete(field)
    } else {
      newAggregates.set(field, aggregateType)
    }

    // Update state
    setColumnAggregates(newAggregates)

    // Save immediately (bypass debounce for aggregate changes)
    if (saveSettingsRef.current) {
      saveSettingsRef.current(columns, newAggregates)
    }
  }, [columns, columnAggregates])

  // Reset to default settings
  const resetToDefaults = useCallback(async () => {
    const listed = listedFieldsRef.current
    const resetColumns = defaultColumns
      // G-2: a reset never resurrects a restricted column.
      .filter(col => !listed || !isPersistableColumn(col.field) || listed.has(col.field))
      .map(col => ({
        ...col,
        visible: col.visible !== false,
        width: col.width || 95,
        pinned: col.pinned,
      }))
    setColumns(resetColumns)
    setColumnAggregates(new Map()) // Clear all aggregates

    // Delete settings from API, then re-read the effective (default) settings.
    try {
      await getGridAdapters().gridSettings.deleteGridSettings(gridId)
      lastSavedSettingsRef.current = ""
      await loadSettings({})
    } catch (error) {
      console.warn(`Failed to delete grid settings for ${gridId}:`, safeErrorSummary(error))
    }
  }, [defaultColumns, gridId, loadSettings])

  // Clear saved settings for this grid (same as resetToDefaults for API version)
  const clearSavedSettings = useCallback(async () => {
    await resetToDefaults()
  }, [resetToDefaults])

  return {
    columns,
    setColumns,
    updateColumnVisibility,
    updateColumnWidth,
    updateColumns,
    columnAggregates,
    updateColumnAggregate,
    resetToDefaults,
    clearSavedSettings,
    isLoading,
    /** `!isLoading` — pass to ServerGrid's `columnsReady` (WEB-316). */
    columnsReady: !isLoading,
    /** The last column-access response (server metadata such as `defaultSort`, `maxExportRows`). */
    access,
  }
}

/**
 * Utility function to clear all grid settings from the database
 */
export async function clearAllGridSettings(): Promise<void> {
  try {
    await getGridAdapters().gridSettings.deleteAllGridSettings()
  } catch (error) {
    console.warn("Failed to clear all grid settings:", safeErrorSummary(error))
  }
}
