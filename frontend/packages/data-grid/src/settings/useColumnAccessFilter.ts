import { useEffect, useMemo, useRef, useState } from 'react'
import { useColumnAccessStore } from '../adapters/GridAdapterProvider'
import type { GridColumnAccessResponseDto } from '../adapters/types'
import { isSyntheticColumn, listedColumns, mergeColumnMeta } from '../access/columnAccess'
import {
  GRID_SETTINGS_RESET_EVENT,
  type GridSettingsResetDetail,
} from './gridSettingsEvents'

/**
 * Applies the caller's column-access rules to a grid's column list.
 *
 * G-2: the server lists ONLY the columns the caller may see. A column absent
 * from the response is removed — from the grid, the column chooser, the menus
 * and the export modal. A column the USER hid is listed with
 * `allowedToView: false` and is kept (the chooser shows it unticked); user
 * visibility itself is `useGridSettings`' job. Position (`sortOrder`) overrides
 * are applied, the server's label (`displayName`) names a column that came
 * without a heading, and its sortable / filterable / dataType metadata is
 * merged in.
 *
 * Semantics:
 *   - Listed          => kept (with overrides and metadata).
 *   - Not listed      => removed entirely.
 *   - Synthetic       => kept (the row-actions column, skeleton placeholders).
 *
 * Caching: BackOffice keyed a module + localStorage cache on a customer id
 * read out of the host's `localStorage.userData`. Both are gone. Rules are
 * cached per gridId in the session store owned by `<GridAdapterProvider>`,
 * which the host remounts at sign-out — so one user's column set can never
 * seed the next user's grid on a shared computer.
 *
 * Failure handling — FAIL CLOSED, NOT OPEN:
 *   - During the initial fetch window, the hook returns an EMPTY column array.
 *     Restricted columns never render just because the rules are slow.
 *   - On error or non-success, it retries with a short backoff; if the retries
 *     fail too it stays 'failed', keeps returning an empty array, and keeps
 *     re-attempting on a slow, bounded cadence so a recovered backend
 *     repopulates the grid without a page reload.
 *   - After one successful load, a failed re-fetch keeps the last good rules.
 *
 * @param gridId  Stable grid identifier (same one used by useGridSettings).
 * @param allColumns  The grid's full column list (before access filtering).
 */

type LoadStatus = 'loading' | 'loaded' | 'failed'

// Initial fetch + this many retries on failure. Total max attempts = 1 + RETRY_COUNT.
const RETRY_COUNT = 2
// Delay before each retry: long enough to ride out a token refresh.
const RETRY_DELAY_MS = 600

// Self-healing after a failed first load: bounded background re-attempts.
const AUTO_RECOVER_DELAY_MS = 2_500
const MAX_AUTO_RECOVERIES = 8

export function useColumnAccessFilter<T extends { field: string; headerName?: string }>(
  gridId: string,
  allColumns: T[],
) {
  const store = useColumnAccessStore()
  // Seed from the session store so remounts render columns immediately.
  const [rules, setRules] = useState<GridColumnAccessResponseDto | null>(() => store.peek(gridId) ?? null)
  const [loadStatus, setLoadStatus] = useState<LoadStatus>(() =>
    store.peek(gridId) ? 'loaded' : 'loading',
  )
  const [refreshToken, setRefreshToken] = useState<unknown>(undefined)

  // True once rules have loaded at least once: after that a re-fetch never
  // blanks the grid, and a failed re-fetch keeps the last-known-good rules.
  const hasLoadedOnceRef = useRef(store.peek(gridId) != null)

  // Background auto-recovery attempts after a failed first load.
  const autoRecoverCountRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const isFirstLoad = !hasLoadedOnceRef.current
    if (isFirstLoad) {
      setLoadStatus('loading')
    }

    // `message` is the store's summary string, never a raw error (H-1).
    const failOrKeep = (message: string): void => {
      if (isFirstLoad) {
        console.error(
          '[ColumnAccessFilter] first load exhausted — failing CLOSED (empty column list).',
          message,
        )
        setRules(null)
        setLoadStatus('failed')
      } else {
        console.warn(
          '[ColumnAccessFilter] re-fetch failed; keeping previously-loaded columns.',
          message,
        )
      }
    }

    const attempt = (attemptsLeft: number, token: unknown): void => {
      store.load(gridId, token).then(result => {
        if (cancelled) return
        if (result.isSuccess && result.response) {
          setRules(result.response)
          setLoadStatus('loaded')
          hasLoadedOnceRef.current = true
          return
        }
        if (attemptsLeft > 0) {
          retryTimer = setTimeout(() => {
            if (!cancelled) attempt(attemptsLeft - 1, {})
          }, RETRY_DELAY_MS)
          return
        }
        failOrKeep(result.message)
      })
    }

    attempt(RETRY_COUNT, refreshToken)

    return () => {
      cancelled = true
      if (retryTimer != null) clearTimeout(retryTimer)
    }
  }, [gridId, refreshToken, store])

  // Self-heal a failed first load with a bounded background re-fetch.
  useEffect(() => {
    if (loadStatus === 'loaded') {
      autoRecoverCountRef.current = 0
      return
    }
    if (loadStatus !== 'failed') return
    if (autoRecoverCountRef.current >= MAX_AUTO_RECOVERIES) return

    const timer = setTimeout(() => {
      autoRecoverCountRef.current += 1
      console.warn(
        `[ColumnAccessFilter] auto-recovering blank grid for ${gridId} ` +
          `(attempt ${autoRecoverCountRef.current}/${MAX_AUTO_RECOVERIES}).`,
      )
      hasLoadedOnceRef.current = false
      setRefreshToken({})
    }, AUTO_RECOVER_DELAY_MS)

    return () => clearTimeout(timer)
  }, [loadStatus, gridId])

  // Re-fetch on the shared reset event for THIS grid (a user reset, or a
  // server-side version bump picked up on tab return). The event itself is the
  // request token, so every consumer of the event shares one fetch.
  useEffect(() => {
    const handleReset = (e: Event) => {
      const detail = (e as CustomEvent<GridSettingsResetDetail>).detail
      if (!detail || detail.gridId !== gridId) return
      setRefreshToken(e)
    }
    window.addEventListener(GRID_SETTINGS_RESET_EVENT, handleReset)
    return () => window.removeEventListener(GRID_SETTINGS_RESET_EVENT, handleReset)
  }, [gridId])

  const filteredColumns = useMemo(() => {
    // FAIL CLOSED on loading + failure.
    const listed = loadStatus === 'loaded' ? listedColumns(rules) : null
    if (!listed) return [] as T[]

    // Step 1: strip, label, metadata — preserving the natural index.
    type Indexed = { col: T; naturalIndex: number; sortOrder: number | null }
    const kept: Indexed[] = []
    allColumns.forEach((col, idx) => {
      if (isSyntheticColumn(col)) {
        kept.push({ col, naturalIndex: idx, sortOrder: null })
        return
      }
      const item = listed.get(col.field)
      if (!item) return // G-2: not listed => removed
      const label = item.displayName && item.displayName.trim() !== '' ? item.displayName.trim() : null
      const withMeta = mergeColumnMeta(col as any, item) as T
      // The screen's own heading wins: it is translated, and it is what the rest of the screen calls the thing.
      const finalCol = label && !col.headerName ? ({ ...withMeta, headerName: label } as T) : withMeta
      kept.push({
        col: finalCol,
        naturalIndex: idx,
        sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : null,
      })
    })

    // Step 2: explicit sortOrder first (ascending, ties by natural index);
    // columns without one trail in their natural order.
    kept.sort((a, b) => {
      if (a.sortOrder !== null && b.sortOrder !== null) {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
        return a.naturalIndex - b.naturalIndex
      }
      if (a.sortOrder !== null) return -1
      if (b.sortOrder !== null) return 1
      return a.naturalIndex - b.naturalIndex
    })

    return kept.map(k => k.col)
  }, [loadStatus, rules, allColumns])

  return {
    /** Columns the current user is allowed to see. */
    filteredColumns,
    /** True while the access rules are being fetched from the backend. */
    loading: loadStatus === 'loading',
    /** True when the fetch failed after all retries; grid will be empty. */
    failed: loadStatus === 'failed',
    /** Force a re-fetch (e.g. after an explicit UI action). */
    refresh: () => setRefreshToken({}),
  }
}

export default useColumnAccessFilter
