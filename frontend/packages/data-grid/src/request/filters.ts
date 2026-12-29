import type { Column, FilterConfig, HeaderSearchConfig } from '../types/grid';

/**
 * The single implementation of the `filters` request parameter.
 *
 * Moved out of ServerGrid (where it was already the one shared builder for the
 * page fetch, the refresh and the export — four copies had drifted before and
 * the export copy dropped the global search). Keeping it pure is what lets the
 * valueless-operator rule (G-12) and the typed header-search operator
 * (WEB-318) be tested without rendering a grid.
 */

/** G-12: operators that carry no value. The server accepts them with an empty one. */
export const VALUELESS_OPERATORS: ReadonlySet<string> = new Set(['blank', 'notBlank']);

export const isValuelessOperator = (operator: unknown): boolean =>
  typeof operator === 'string' && VALUELESS_OPERATORS.has(operator);

/**
 * True for a condition that must be applied: a value-less operator (`blank`,
 * `notBlank`), or any other operator with a non-blank value.
 *
 * G-12: every "does this condition count?" check used to be
 * `condition.value && condition.value.trim() !== ""`, which silently dropped
 * `blank` / `notBlank` — they have no value by definition.
 */
export function isActiveCondition(condition: { operator?: unknown; value?: unknown } | null | undefined): boolean {
  if (!condition) return false;
  if (isValuelessOperator(condition.operator)) return true;
  return condition.value !== null && condition.value !== undefined && String(condition.value).trim() !== '';
}

export function activeConditions<T extends { operator?: unknown; value?: unknown }>(
  conditions: readonly T[] | null | undefined,
): T[] {
  return (conditions ?? []).filter(isActiveCondition);
}

/**
 * Transform a header-search value based on column type so the backend matches
 * it correctly. Booleans are serialized as "True"/"False" (the server reads
 * true/false/1/0/yes/no case-insensitively), and date/datetime pickers emit ISO
 * fragments the server needs in "YYYY-MM-DD" form.
 */
export const transformHeaderSearchValue = (column: Column | undefined, raw: string): string => {
  const value = raw.trim();
  if (!value) return value;
  if (column?.dataType === 'boolean') {
    if (value === 'true') return 'True';
    if (value === 'false') return 'False';
    return value;
  }
  if (column?.dataType === 'date' && value.includes('-')) {
    // Input type="date" already returns YYYY-MM-DD
    return value;
  }
  if (column?.dataType === 'datetime' && value.includes('T')) {
    // Input type="datetime-local" returns "YYYY-MM-DDTHH:mm" — strip the time
    // so the server compares the whole business day.
    return value.split('T')[0];
  }
  return value;
};

/**
 * Operator to use for a header-search box, chosen from the column's type.
 *
 * WEB-318: this used to be hardcoded to "contains" for every column, so typing
 * 3 in a PRICE box became LIKE '%3%' and matched 13.99, 3.85, 23.00 and 30.
 * Text columns still use contains, which is what a per-column quick search
 * should do; typed columns — including a `uuid` from the server metadata —
 * compare with equals (mirrors `GridColumnType.HeaderSearchOperator()`).
 */
export const headerSearchOperator = (column: Pick<Column, 'dataType'> | undefined): 'equals' | 'contains' => {
  switch (column?.dataType) {
    case 'number':
    case 'boolean':
    case 'date':
    case 'datetime':
    case 'time':
    case 'uuid':
      return 'equals';
    default:
      return 'contains';
  }
};

/** One item of the wire `filters` array (docs/11 § 0.1). */
export interface RequestFilter {
  col: string;
  type: string;
  value: unknown;
  operatorType: 'and' | 'or';
}

/**
 * Builds the `filters` payload from the grid's filter and header-search state.
 *
 * @param allowedFields G-2: when known, the fields the caller may see. A filter
 *   on any other field (restored from a URL written by a more privileged user,
 *   say) is never sent — the server would reject the whole request with
 *   GRID_COLUMN_NOT_ALLOWED.
 */
export function buildRequestFilters(
  filterConfig: FilterConfig | Record<string, any>,
  headerSearchConfig: HeaderSearchConfig,
  columns: readonly Column[],
  allowedFields?: ReadonlySet<string> | null,
): RequestFilter[] {
  const filters: RequestFilter[] = [];
  const allowed = (field: string) => !allowedFields || allowedFields.has(field);
  /** The column's own reading of a typed text, if it has one and the caller may see every field it asks for. */
  const read = (field: string, typed: string): boolean => {
    const asked = columns.find((col) => col.field === field)?.searchFilters?.(typed.trim());
    if (!asked || !asked.every(({ col }) => allowed(col))) return false;
    filters.push(...asked.map((one) => ({ ...one, operatorType: 'and' as const })));
    return true;
  };

  Object.entries(filterConfig ?? {}).forEach(([field, config]: [string, any]) => {
    const conditions = activeConditions(config?.conditions);
    if (conditions.length === 0) return;

    if (field === 'globalSearch') {
      // Conditions of a global search are ORed with each other.
      conditions.forEach((condition: any, index: number) => {
        const col = condition.field || field;
        if (!allowed(col)) return;
        filters.push({
          col,
          type: condition.operator,
          value: isValuelessOperator(condition.operator) ? '' : condition.value,
          operatorType: index === 0 ? 'and' : 'or',
        });
      });
      return;
    }

    if (!allowed(field)) return;
    const [only, second] = conditions as { operator?: unknown; value?: unknown }[];
    if (
      !second &&
      (only?.operator === 'equals' || only?.operator === 'contains') &&
      typeof only.value === 'string' &&
      read(field, only.value)
    )
      return;
    const logic = typeof config?.logic === 'string' && config.logic.toLowerCase() === 'or' ? 'or' : 'and';
    // As in the header search: "Waiting" is what a person reads and types, `checkedIn` what the server
    // stores. Unchanged, the server matches no status and quietly drops the condition.
    const toServer = columns.find((col) => col.field === field)?.searchValueTransformer;
    conditions.forEach((condition: any) => {
      filters.push({
        col: field,
        type: condition.operator,
        // G-12: a value-less operator goes out with an empty value.
        value: isValuelessOperator(condition.operator)
          ? ''
          : toServer && typeof condition.value === 'string'
            ? toServer(condition.value)
            : condition.value,
        operatorType: logic,
      });
    });
  });

  // Per-column header search boxes.
  Object.entries(headerSearchConfig ?? {}).forEach(([field, searchValue]) => {
    if (!searchValue || searchValue.trim() === '') return;
    if (!allowed(field)) return;
    if (read(field, searchValue)) return;
    const column = columns.find((col) => col.field === field);
    let transformedValue = transformHeaderSearchValue(column, searchValue);
    if (column?.searchValueTransformer) {
      transformedValue = column.searchValueTransformer(transformedValue);
    }
    filters.push({
      col: field,
      type: headerSearchOperator(column),
      value: transformedValue,
      operatorType: 'and',
    });
  });

  return filters;
}

/**
 * A copy of `filterConfig` with only the active conditions of allowed fields.
 * Returns the same object when nothing had to go, so memoised consumers do
 * not re-render.
 */
export function pruneFilterConfig<T extends FilterConfig | Record<string, any>>(
  filterConfig: T,
  allowedFields?: ReadonlySet<string> | null,
): T {
  let changed = false;
  const next: Record<string, any> = {};
  for (const [field, config] of Object.entries(filterConfig ?? {})) {
    if (field !== 'globalSearch' && allowedFields && !allowedFields.has(field)) {
      changed = true;
      continue;
    }
    const conditions = activeConditions((config as any)?.conditions);
    if (conditions.length === 0) {
      changed = true;
      continue;
    }
    if (conditions.length !== (config as any).conditions.length) {
      changed = true;
      next[field] = { ...(config as any), conditions };
    } else {
      next[field] = config;
    }
  }
  return changed ? (next as T) : filterConfig;
}
