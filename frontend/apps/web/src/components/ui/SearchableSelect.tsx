import React, { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LoadOptions, ResolveOptions, SelectOption } from '@/types/lookup';
import { Icon } from './Icon';
import { OptionBadge, SelectPanel, Spin, type OptionRenderState } from './select/SelectPanel';
import { useOptionSource } from './select/useOptionSource';

export type { SelectOption, LoadOptions, ResolveOptions, OptionRenderState };

/**
 * The dropdown — one for the whole product (ported from NSS).
 *
 * A search box inside the panel (once a list is long enough to need one, and
 * always for a server lookup), arrow keys to move, Enter to choose, Escape to
 * back out, an optional clear button, an optional badge before a label, and
 * long lists rendered a page at a time as you scroll.
 *
 * Kept from the port, each because the thing it replaced got it wrong: typing
 * on the closed control opens it with that text searched; Escape inside closes
 * the DROPDOWN, not the dialog it sits in; focus returns to the control after a
 * choice; Tab from the open panel moves on to the next field; grouped options
 * have headers the keyboard skips.
 *
 * Added for Medzivo (docs/10 §2):
 *  - async mode: `loadOptions(search, page)` against the lookup contract, with
 *    a debounce, a minimum search length, the next page on scroll, and the
 *    labels of already-chosen values resolved through `resolveOptions(ids)`;
 *  - `forwardRef` with `focus()`, and a hidden input carrying `name`, so React
 *    Hook Form can focus the field on a validation error;
 *  - `renderOption` for rows that need more than a label, badge and hint.
 */

export interface SearchableSelectHandle {
  focus: () => void;
  blur: () => void;
}

export interface SelectBaseProps {
  /** Static options. Optional in async mode, where they seed the known labels. */
  options?: SelectOption[] | undefined;
  /** Async mode: one page of a server lookup (`page` is 1-based). */
  loadOptions?: LoadOptions | undefined;
  /** Async mode: labels for chosen values the loaded pages do not contain. */
  resolveOptions?: ResolveOptions | undefined;
  /** Async mode: characters needed before searching (0 lists the first page on open). */
  minSearchLength?: number;
  /** Async mode: pause after the last keystroke, in ms. */
  debounceMs?: number;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  loading?: boolean | undefined;
  /** `auto` shows the search box past {@link SEARCH_THRESHOLD} options — and always in async mode. */
  searchable?: boolean | 'auto';
  /** `md` for forms, `sm` for toolbar filters. */
  size?: 'md' | 'sm';
  /** Static mode: rendered at most this many at a time; more appear as the list scrolls. */
  pageSize?: number;
  searchFn?: ((option: SelectOption, term: string) => boolean) | undefined;
  emptyText?: string | undefined;
  className?: string | undefined;
  triggerClassName?: string | undefined;
  /** Width of the open panel, when the control is narrower than its longest option. */
  panelMinWidth?: number | undefined;
  renderOption?: ((option: SelectOption, state: OptionRenderState) => React.ReactNode) | undefined;
  onBlur?: (() => void) | undefined;
  id?: string | undefined;
  name?: string | undefined;
  'aria-label'?: string | undefined;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: boolean | undefined;
}

export interface SearchableSelectProps extends SelectBaseProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * A cross that empties the value. Off by default: most form selects must hold
   * a value, and a clear button on a required field produces a blank the server rejects.
   */
  clearable?: boolean | undefined;
}

export const SEARCH_THRESHOLD = 7;
export const DEFAULT_DEBOUNCE_MS = 250;
const DEFAULT_PAGE_SIZE = 50;

export function firstEnabled(options: SelectOption[]): number {
  return options.findIndex((option) => !option.disabled);
}

export const SearchableSelect = React.forwardRef<SearchableSelectHandle, SearchableSelectProps>(
  function SearchableSelect(
    {
      value,
      onChange,
      options,
      loadOptions,
      resolveOptions,
      minSearchLength = 0,
      debounceMs = DEFAULT_DEBOUNCE_MS,
      placeholder,
      disabled = false,
      loading = false,
      clearable = false,
      searchable = 'auto',
      size = 'md',
      pageSize = DEFAULT_PAGE_SIZE,
      searchFn,
      emptyText,
      className = '',
      triggerClassName = '',
      panelMinWidth,
      renderOption,
      onBlur,
      id,
      name,
      'aria-label': ariaLabel,
      'aria-invalid': ariaInvalid,
      'aria-describedby': ariaDescribedBy,
      'aria-required': ariaRequired,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const listId = useId();
    const optionId = useCallback((index: number) => `${listId}-opt-${index}`, [listId]);

    const triggerRef = useRef<HTMLButtonElement>(null);
    const wrapRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(-1);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => triggerRef.current?.focus(),
        blur: () => triggerRef.current?.blur(),
      }),
      [],
    );

    const source = useOptionSource({
      open,
      query,
      options,
      loadOptions,
      resolveOptions,
      minSearchLength,
      debounceMs,
      pageSize,
      searchFn,
      selectedValues: value ? [value] : [],
    });
    const items = source.items;
    const withSearch =
      searchable === 'auto'
        ? source.async || (options?.length ?? 0) > SEARCH_THRESHOLD
        : searchable;
    const selected = value ? source.optionFor(value) : undefined;

    /* ── Opening and closing ─────────────────────────────────────────────── */

    const close = useCallback(
      (refocus: boolean) => {
        setOpen(false);
        setQuery('');
        setActive(-1);
        if (refocus) triggerRef.current?.focus();
        else onBlur?.();
      },
      [onBlur],
    );

    const openWith = useCallback(
      (seed = '') => {
        if (disabled) return;
        setQuery(seed);
        setOpen(true);
      },
      [disabled],
    );

    useEffect(() => {
      if (!open) return;
      const onDown = (event: MouseEvent) => {
        const target = event.target as Node;
        if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
        close(false);
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, [open, close]);

    // Start on the chosen option — or the first choosable one — whenever a list arrives.
    const itemsKey = items.length > 0 ? items[0]!.value : '';
    useEffect(() => {
      if (!open) return;
      const current = items.findIndex((option) => option.value === value);
      setActive(current >= 0 && !query.trim() ? current : firstEnabled(items));
      // Keyed on the FIRST item: a new search result resets the cursor, a page appended below does not.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [open, itemsKey]);

    /* ── Choosing ────────────────────────────────────────────────────────── */

    const choose = (option: SelectOption) => {
      if (option.disabled) return;
      source.remember([option]);
      if (option.value !== value) onChange(option.value);
      close(true);
    };

    const move = (step: 1 | -1) => {
      if (items.length === 0) return;
      let next = active;
      for (let tries = 0; tries < items.length; tries += 1) {
        next = Math.min(items.length - 1, Math.max(0, next + step));
        if (!items[next]?.disabled) break;
      }
      setActive(next);
      // Reaching the rendered end pulls in the next page, so arrowing through a
      // long list is not stopped by the paging.
      if (step === 1 && next >= items.length - 1 && source.hasMore) source.loadMore();
    };

    const onKeyDown = (event: React.KeyboardEvent) => {
      if (disabled) return;

      if (!open) {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
          event.preventDefault();
          openWith();
          return;
        }
        // The clear cross is a mouse target; Backspace is the keyboard's way to it.
        if ((event.key === 'Backspace' || event.key === 'Delete') && clearable && value) {
          event.preventDefault();
          onChange('');
          return;
        }
        // Type to open: the first character is the start of the search.
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          if (withSearch) {
            event.preventDefault();
            openWith(event.key);
          } else {
            const hit = (options ?? []).find((option) =>
              option.label.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
            );
            if (hit && !hit.disabled && hit.value !== value) onChange(hit.value);
          }
        }
        return;
      }

      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          move(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          move(-1);
          break;
        case 'Home':
          if (!withSearch) {
            event.preventDefault();
            setActive(firstEnabled(items));
          }
          break;
        case 'End':
          if (!withSearch) {
            event.preventDefault();
            setActive(items.length - 1);
          }
          break;
        case 'Enter': {
          event.preventDefault();
          const option = items[active];
          if (option) choose(option);
          break;
        }
        case 'Escape':
          // Stopped here, or the dialog this sits in closes on the same key.
          event.preventDefault();
          event.stopPropagation();
          close(true);
          break;
        case 'Tab':
          // Back onto the trigger before the browser acts, so Tab carries on to the
          // next field instead of falling off the end of the page from the portal.
          close(true);
          break;
      }
    };

    /* ── Drawing ─────────────────────────────────────────────────────────── */

    const sizing = size === 'sm' ? 'h-8 text-sm ps-2.5 pointer-coarse:h-10' : 'h-9 text-base ps-3 pointer-coarse:h-11 pointer-coarse:text-md';
    const showClear = clearable && Boolean(value) && !disabled;
    const endPadding =
      size === 'sm'
        ? showClear
          ? 'pe-12 pointer-coarse:pe-16'
          : 'pe-7'
        : showClear
          ? 'pe-14 pointer-coarse:pe-18'
          : 'pe-9';

    return (
      <div
        ref={wrapRef}
        className={`relative ${size === 'sm' ? 'inline-flex' : 'w-full'} ${className}`}
      >
        <button
          ref={triggerRef}
          type="button"
          id={id}
          // The WAI-ARIA "select-only combobox": a native <select> cannot hold a
          // search box, a server lookup, groups, badges or hints.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          aria-required={ariaRequired}
          disabled={disabled}
          onClick={() => (open ? close(true) : openWith())}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!open) onBlur?.();
          }}
          className={`group flex w-full min-w-0 items-center gap-2 rounded-md border text-start outline-none transition-[background-color,border-color,box-shadow] duration-100 ${sizing} ${endPadding} bg-surface ${
            open
              ? 'border-pen-600 ring-2 ring-pen-200'
              : 'border-field hover:border-graphite-500 focus-visible:border-pen-600 focus-visible:ring-2 focus-visible:ring-pen-200'
          } disabled:cursor-not-allowed disabled:border-rule disabled:bg-inset disabled:text-graphite-600 aria-[invalid=true]:border-strike-500 ${triggerClassName}`}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {selected ? (
              <>
                <span className="truncate text-ink">{selected.label}</span>
                {selected.badge ? <OptionBadge text={selected.badge} /> : null}
              </>
            ) : value && source.resolving ? (
              <span className="truncate text-graphite-500">{t('common.loading')}</span>
            ) : value ? (
              <span className="truncate text-ink">{value}</span>
            ) : (
              <span className="truncate text-graphite-500">
                {placeholder ?? t('select.placeholder')}
              </span>
            )}
          </span>
          {loading || (value && source.resolving) ? <Spin /> : null}
        </button>

        {showClear ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('select.clear')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange('');
              triggerRef.current?.focus();
            }}
            className={`absolute top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:size-10 ${
              size === 'sm' ? 'end-6' : 'end-8'
            }`}
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}

        <Icon
          name="chevronDown"
          size={16}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-graphite-400 transition-transform duration-150 ${
            size === 'sm' ? 'end-1.5' : 'end-2.5'
          } ${open ? 'rotate-180' : ''}`}
        />

        {name ? <input type="hidden" name={name} value={value} /> : null}

        {open ? (
          <SelectPanel
            anchorRef={triggerRef}
            panelRef={panelRef}
            searchRef={searchRef}
            listRef={listRef}
            listId={listId}
            optionId={optionId}
            size={size}
            panelMinWidth={panelMinWidth}
            withSearch={withSearch}
            query={query}
            onQueryChange={setQuery}
            source={source}
            active={active}
            onActiveChange={setActive}
            isSelected={(candidate) => candidate === value}
            onChoose={choose}
            onKeyDown={onKeyDown}
            minSearchLength={minSearchLength}
            emptyText={emptyText}
            renderOption={renderOption}
            label={ariaLabel}
          />
        ) : null}
      </div>
    );
  },
);

/**
 * A compact select for a screen's toolbar — the small size of the same
 * dropdown the forms use, so a row of filters and buttons shares one baseline.
 */
export function SelectFilter({
  label,
  value,
  onChange,
  options,
  className = '',
}: {
  /** Not shown — the chosen value is the visible label — but announced. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}) {
  return (
    <SearchableSelect
      size="sm"
      aria-label={label}
      value={value}
      onChange={onChange}
      options={options}
      className={className}
      triggerClassName="min-w-[9rem]"
    />
  );
}
