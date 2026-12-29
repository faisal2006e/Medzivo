import type { GridSortState } from './buildRequest';

/**
 * G-10: which sort a grid request carries.
 *
 * BackOffice defaulted `defaultSortColumn` to `"id"`, and every request of a
 * grid whose host passed no sort went out as `sortColumn=id` — a 400 on any
 * grid where `id` is not a sortable column. There is no client-side default
 * any more: the sort comes from (in order) the grid's own state — the URL, the
 * host's `defaultSortColumn`, a click — and otherwise from the grid
 * definition's `defaultSort` in the column-access response. With none of them
 * the request carries no `sortColumn` and the server applies its default.
 */

export interface EffectiveSortInput {
  /** The grid's sort state: restored from the URL, the host's default, or the user's last click. */
  sort: GridSortState | null | undefined;
  /** True once the user has sorted or cleared the sort: the server default no longer applies. */
  userTouched: boolean;
  /** `defaultSort` from the column-access response. */
  accessDefault?: { column: string; direction?: string | null } | null;
  /** Fields the caller may see (the column-access response), or null when unknown. */
  listedFields: ReadonlySet<string> | null;
  /** Fields the server says are not sortable. */
  unsortableFields?: ReadonlySet<string>;
}

export function resolveEffectiveSort({
  sort,
  userTouched,
  accessDefault,
  listedFields,
  unsortableFields,
}: EffectiveSortInput): GridSortState | null {
  // A sort the server would reject (a restricted or unsortable column) is never sent.
  const acceptable = (field: string | undefined): boolean =>
    !!field && (!listedFields || listedFields.has(field)) && !unsortableFields?.has(field);

  if (sort?.field && acceptable(sort.field)) {
    return { field: sort.field, direction: sort.direction === 'desc' ? 'desc' : 'asc' };
  }
  // The user chose "no sort" (or a sort that is not allowed): send nothing.
  if (userTouched) return null;

  if (accessDefault?.column && acceptable(accessDefault.column)) {
    return { field: accessDefault.column, direction: accessDefault.direction === 'desc' ? 'desc' : 'asc' };
  }
  return null;
}

/**
 * Reads this grid's persisted sort from the URL. A sort field that is not a
 * column of this grid belongs to another screen and is ignored.
 */
export function readSortFromSearch(
  search: string,
  fieldParam: string,
  directionParam: string,
  validFields: ReadonlySet<string>,
): { sort: GridSortState | null; stale: boolean } {
  const params = new URLSearchParams(search);
  const field = params.get(fieldParam);
  const direction = params.get(directionParam);
  if (!field) return { sort: null, stale: false };
  if (!validFields.has(field)) return { sort: null, stale: true };
  if (direction !== 'asc' && direction !== 'desc') return { sort: null, stale: false };
  return { sort: { field, direction }, stale: false };
}
