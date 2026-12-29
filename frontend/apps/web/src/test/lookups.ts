import { http as mswHttp } from 'msw';
import type { LookupItemDto } from '@/types/lookup';
import { apiPath, ok } from './server';

/**
 * A lookup endpoint (docs/11 §0.2) over a fixed list: `?search=` filters by
 * label, `?ids=` returns exactly those items — what the dropdowns ask for.
 */
export function lookupHandler(path: string, items: LookupItemDto[]) {
  return mswHttp.get(apiPath(path), ({ request }) => {
    const url = new URL(request.url);
    const ids = url.searchParams.get('ids');
    const search = (url.searchParams.get('search') ?? '').toLowerCase();
    const list = ids
      ? items.filter((item) => ids.split(',').includes(item.value))
      : items.filter((item) => item.label.toLowerCase().includes(search));
    return ok({ items: list, hasMore: false });
  });
}

export const BRANCH_ITEMS: LookupItemDto[] = [
  { value: '1', label: 'Main clinic', badge: 'MAIN', hint: null, disabled: false },
  { value: '2', label: 'Riverside', badge: 'RIV', hint: null, disabled: false },
];
