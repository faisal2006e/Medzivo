import type { FilterConfig, FilterLogic } from '../types/grid';
import { activeConditions } from '../request/filters';
import { safeErrorSummary } from '../i18n/gridText';

/**
 * G-5: a grid's column filters in the URL query string.
 *
 * BackOffice wrote them as `filter_{field}` — shared by every grid on the page,
 * so two grids with an `amount` column read each other's filters and
 * "Clear all" on one grid deleted every grid's filters. The value was also
 * encoded twice (an `encodeURIComponent` inside `URLSearchParams`, which
 * encodes again) and read back with up to three decode passes.
 *
 * Now: keys are `filter_{gridId}_{field}`, only this grid's keys are ever
 * written or deleted, and the value is encoded exactly once, by
 * URLSearchParams. A grid without a `gridId` keeps the legacy `filter_{field}`
 * key (there is nothing to namespace it with), but still only touches the
 * fields it owns.
 */

export const filterParamKey = (gridId: string | undefined, field: string): string =>
  gridId ? `filter_${gridId}_${field}` : `filter_${field}`;

const parseLogic = (logic: unknown): FilterLogic => (logic === 'OR' ? 'OR' : 'AND');

/**
 * This grid's filters, restored from `search`, for the given fields only.
 * G-12: value-less conditions (`blank` / `notBlank`) survive the round trip.
 */
export function readFiltersFromSearch(
  search: string,
  gridId: string | undefined,
  fields: Iterable<string>,
): FilterConfig {
  const params = new URLSearchParams(search);
  const filters: FilterConfig = {};
  for (const field of new Set(fields)) {
    const raw = params.get(filterParamKey(gridId, field));
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.warn(`[ServerGrid] ignoring an unreadable URL filter for "${field}"`, safeErrorSummary(error));
      continue;
    }
    const conditions = activeConditions((parsed as { conditions?: unknown[] })?.conditions as any[]);
    if (conditions.length === 0) continue;
    filters[field] = {
      conditions: conditions.map((c: any, i: number) => ({
        id: String(c.id ?? `${field}-${i}`),
        operator: c.operator,
        value: c.value ?? '',
      })),
      logic: parseLogic((parsed as { logic?: unknown }).logic),
    };
  }
  return filters;
}

/**
 * `search` with this grid's filter keys rewritten to match `config`: a field
 * with active conditions is set, every other owned field is deleted. Keys of
 * other grids, and every non-filter parameter, are left exactly as they were.
 *
 * @param ownedFields every field of this grid (its columns); keys for these are
 *   deleted when `config` has nothing for them. Fields present in `config` are
 *   always owned.
 * @returns the new query string, without the leading `?`.
 */
export function writeFiltersToSearch(
  search: string,
  gridId: string | undefined,
  config: FilterConfig | Record<string, any>,
  ownedFields: Iterable<string>,
): string {
  const params = new URLSearchParams(search);
  const fields = new Set<string>([...ownedFields, ...Object.keys(config ?? {})]);
  for (const field of fields) {
    if (field === 'globalSearch') continue;
    const key = filterParamKey(gridId, field);
    const conditions = activeConditions((config as any)?.[field]?.conditions);
    if (conditions.length > 0) {
      // Encoded once, by URLSearchParams.
      params.set(key, JSON.stringify({ conditions, logic: parseLogic((config as any)[field].logic) }));
    } else {
      params.delete(key);
    }
  }
  return params.toString();
}

/**
 * Like `writeFiltersToSearch`, but returns null when none of this grid's keys
 * would change — so the grid never rewrites (and re-encodes) a URL it has
 * nothing to say about.
 */
export function syncFiltersInSearch(
  search: string,
  gridId: string | undefined,
  config: FilterConfig | Record<string, any>,
  ownedFields: Iterable<string>,
): string | null {
  const owned = new Set<string>([...ownedFields, ...Object.keys(config ?? {})]);
  const next = writeFiltersToSearch(search, gridId, config, owned);
  const before = new URLSearchParams(search);
  const after = new URLSearchParams(next);
  for (const field of owned) {
    const key = filterParamKey(gridId, field);
    if (before.get(key) !== after.get(key)) return next;
  }
  return null;
}

/**
 * Replaces the query string without a navigation, keeping the router's own
 * history state (React Router stores its `idx`/`key` there — wiping it with
 * `{}`, as the port used to, breaks back/forward bookkeeping).
 */
export function replaceSearch(search: string): void {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  window.history.replaceState(window.history.state, '', url);
}
