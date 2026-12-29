import type {
  LoadOptions,
  LookupItemDto,
  LookupResultDto,
  ResolveOptions,
  SelectOption,
} from '@/types/lookup';
import { fmt } from '@/utils/format';
import { apiGet } from './client';

/**
 * A server lookup (docs/11 §0.2) as the two callbacks an async dropdown needs:
 *
 *   <SearchableSelect value={roleId} onChange={setRoleId} {...lookup(API.ROLES.LOOKUP)} />
 *
 * `loadOptions` pages through `?search=&page=&pageSize=`; `resolveOptions`
 * labels already-chosen values with `?ids=` (which ignores search and paging).
 * Create it once per endpoint — at module scope or in a `useMemo` — though the
 * dropdown tolerates a fresh pair each render.
 */
export interface LookupOptions {
  pageSize?: number;
  /** Extra query parameters, e.g. `{ includeInactive: true }` or a filter. */
  params?: Record<string, unknown>;
}

export const DEFAULT_LOOKUP_PAGE_SIZE = 20;

/** The server writes a date in a hint as `1988-04-12`; a clinic reads it in its own format. */
function withClinicDates(hint: string): string {
  return hint.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => fmt().date(date));
}

export function toSelectOption(item: LookupItemDto): SelectOption {
  return {
    value: String(item.value),
    label: item.label,
    ...(item.badge ? { badge: item.badge } : {}),
    ...(item.hint ? { hint: withClinicDates(item.hint) } : {}),
    ...(item.group ? { group: item.group } : {}),
    ...(item.disabled ? { disabled: true } : {}),
  };
}

export function lookup(
  endpoint: string,
  options: LookupOptions = {},
): { loadOptions: LoadOptions; resolveOptions: ResolveOptions } {
  const pageSize = options.pageSize ?? DEFAULT_LOOKUP_PAGE_SIZE;
  const extra = options.params ?? {};

  const loadOptions: LoadOptions = async (search, page, signal) => {
    const result = await apiGet<LookupResultDto>(
      endpoint,
      { ...extra, ...(search ? { search } : {}), page, pageSize },
      signal,
    );
    return { items: (result?.items ?? []).map(toSelectOption), hasMore: Boolean(result?.hasMore) };
  };

  const resolveOptions: ResolveOptions = async (values, signal) => {
    const ids = values.filter(Boolean);
    if (ids.length === 0) return [];
    // A chosen value may be inactive now; it must still be named.
    const result = await apiGet<LookupResultDto>(
      endpoint,
      { ...extra, ids: ids.join(','), includeInactive: true },
      signal,
    );
    return (result?.items ?? []).map(toSelectOption);
  };

  return { loadOptions, resolveOptions };
}
