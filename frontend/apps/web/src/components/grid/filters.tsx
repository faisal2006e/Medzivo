import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { lookup } from '@/api/lookup';
import { Button } from '@/components/ui/Button';
import { ToggleFilter } from '@/components/ui/Checkbox';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import type { SelectOption } from '@/types/lookup';

export { ToggleFilter };

/**
 * Toolbar filters for a list screen — the grid's DECLARED parameters
 * (`categoryId`, `lowStock`, …), as opposed to the column filters the grid
 * draws itself. A filter row reads left to right as a sentence: "Soft drinks ·
 * Cola Co · Active · low stock only".
 */

/** The row of filters above a grid. Labelled, so a screen reader announces the group. */
export function GridToolbar({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // A <fieldset> would bring a border and a legend a row of filters does not want.
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {children}
    </div>
  );
}

/** What the grid under a toolbar has set of its own, and how the two clear each other. */
export interface GridFilters {
  filtered: boolean;
  clear: () => void;
  /** The toolbar says how what it has set is cleared. */
  setToolbarClear: (clear: () => void) => void;
}

export const GridFiltersContext = createContext<GridFilters | null>(null);

/**
 * The one button that shows the whole list again: the toolbar's choices, the columns' filters and what
 * is typed over the columns. There while any of them is set.
 */
export function ClearFilters({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  const { t } = useTranslation();
  const grid = useContext(GridFiltersContext);
  const setToolbarClear = grid?.setToolbarClear;
  useEffect(() => setToolbarClear?.(onClear), [setToolbarClear, onClear]);
  if (!filtered && !grid?.filtered) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        onClear();
        grid?.clear();
      }}
    >
      {t('common.clearFilters')}
    </Button>
  );
}

export interface LookupFilterProps {
  /** Shown while nothing is chosen, and announced as the control's name. */
  label: string;
  endpoint: string;
  value: string;
  onChange: (value: string) => void;
  /** Extra lookup parameters (`includeInactive`, …). Memoise. */
  params?: Record<string, unknown>;
  /** Width of the open panel, for long labels. */
  panelMinWidth?: number;
}

/** A server lookup as a compact, clearable filter. */
export function LookupFilter({
  label,
  endpoint,
  value,
  onChange,
  params,
  panelMinWidth = 260,
}: LookupFilterProps) {
  const paramsKey = JSON.stringify(params ?? {});
  const source = useMemo(
    () => lookup(endpoint, { params: JSON.parse(paramsKey) as Record<string, unknown> }),
    [endpoint, paramsKey],
  );
  return (
    <SearchableSelect
      size="sm"
      aria-label={label}
      placeholder={label}
      clearable
      value={value}
      onChange={onChange}
      panelMinWidth={panelMinWidth}
      triggerClassName="min-w-[10rem] max-w-[16rem]"
      {...source}
    />
  );
}

export interface ChoiceFilterProps {
  label: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
}

/** A fixed set of choices ("Active", "Inactive") as a compact, clearable filter; clear = all. */
export function ChoiceFilter({ label, options, value, onChange }: ChoiceFilterProps) {
  return (
    <SearchableSelect
      size="sm"
      aria-label={label}
      placeholder={label}
      clearable
      searchable={false}
      value={value}
      onChange={onChange}
      options={options}
      triggerClassName="min-w-[9rem]"
    />
  );
}

/**
 * Filter values for a toolbar, seeded ONCE from the address — so a link such
 * as `/appointments?status=booked` opens the screen already filtered — then
 * kept in state. The grid writes its own column filters to the address; these
 * stay out of its way.
 *
 * `usual`: what a screen starts with when the address narrows nothing itself.
 */
export function useSeededFilters<K extends string>(
  keys: readonly K[],
  usual?: Partial<Record<K, string>>,
): [Record<K, string>, (key: K, value: string) => void, () => void] {
  const [searchParams] = useSearchParams();
  const [values, setValues] = useState(() => {
    const narrowed = [...searchParams.keys()].some(
      (name) => keys.some((key) => key === name) || name.startsWith('filter_'),
    );
    const start = narrowed ? undefined : usual;
    return Object.fromEntries(
      keys.map((key) => [key, searchParams.get(key) ?? start?.[key] ?? '']),
    ) as Record<K, string>;
  });
  const set = useCallback(
    (key: K, value: string) => setValues((current) => ({ ...current, [key]: value })),
    [],
  );
  const clear = useCallback(
    () =>
      setValues(
        (current) =>
          Object.fromEntries(Object.keys(current).map((key) => [key, ''])) as Record<K, string>,
      ),
    [],
  );
  return [values, set, clear];
}

/** An id filter's value for the grid: a number, or nothing at all. */
export function idParam(value: string): number | undefined {
  const number = Number(value);
  return value !== '' && Number.isInteger(number) && number > 0 ? number : undefined;
}

/** A yes/no filter's value for the grid: `true`, `false`, or nothing at all. */
export function boolParam(value: string): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

/** Drops the parameters nobody set, so the grid's request carries only real filters. */
export function compactParams(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== ''),
  );
}
