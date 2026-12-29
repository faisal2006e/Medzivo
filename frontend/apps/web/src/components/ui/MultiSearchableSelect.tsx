import React, { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SelectOption } from '@/types/lookup';
import { Icon } from './Icon';
import {
  DEFAULT_DEBOUNCE_MS,
  SEARCH_THRESHOLD,
  firstEnabled,
  type SearchableSelectHandle,
  type SelectBaseProps,
} from './SearchableSelect';
import { SelectPanel, Spin } from './select/SelectPanel';
import { useOptionSource } from './select/useOptionSource';

export interface MultiSearchableSelectProps extends SelectBaseProps {
  value: string[];
  onChange: (value: string[]) => void;
  /** Chips shown before collapsing the rest into "+3". */
  maxChips?: number;
}

const DEFAULT_PAGE_SIZE = 50;

/**
 * The multi-select variant (report filters, role pickers): the same panel,
 * keyboard and async lookup as {@link SearchableSelect}, holding `string[]`.
 *
 * Choosing toggles and KEEPS the panel open — picking five locations should not
 * take five trips. Each chosen value is a chip with its own remove button;
 * Backspace on the closed control removes the last one.
 */
export const MultiSearchableSelect = React.forwardRef<
  SearchableSelectHandle,
  MultiSearchableSelectProps
>(function MultiSearchableSelect(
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
    maxChips = 6,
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

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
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
    selectedValues: value,
  });
  const items = source.items;
  const withSearch =
    searchable === 'auto' ? source.async || (options?.length ?? 0) > SEARCH_THRESHOLD : searchable;
  const chosen = new Set(value);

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

  const openWith = (seed = '') => {
    if (disabled) return;
    setQuery(seed);
    setOpen(true);
  };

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

  const itemsKey = items.length > 0 ? items[0]!.value : '';
  useEffect(() => {
    if (open) setActive(firstEnabled(items));
    // A new result list resets the cursor; a page appended below does not.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemsKey]);

  const toggle = (option: SelectOption) => {
    if (option.disabled) return;
    source.remember([option]);
    onChange(
      chosen.has(option.value) ? value.filter((v) => v !== option.value) : [...value, option.value],
    );
  };

  const remove = (removed: string) => {
    onChange(value.filter((v) => v !== removed));
  };

  const move = (step: 1 | -1) => {
    if (items.length === 0) return;
    let next = active;
    for (let tries = 0; tries < items.length; tries += 1) {
      next = Math.min(items.length - 1, Math.max(0, next + step));
      if (!items[next]?.disabled) break;
    }
    setActive(next);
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
      if (event.key === 'Backspace' && value.length > 0) {
        event.preventDefault();
        remove(value[value.length - 1]!);
        return;
      }
      if (
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        withSearch
      ) {
        event.preventDefault();
        openWith(event.key);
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
      case 'Enter': {
        event.preventDefault();
        const option = items[active];
        if (option) toggle(option);
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(true);
        break;
    }
  };

  const sizing =
    size === 'sm'
      ? 'min-h-8 text-sm ps-1.5 py-0.5 pointer-coarse:min-h-10'
      : 'min-h-9 text-base ps-1.5 py-1 pointer-coarse:min-h-11 pointer-coarse:text-md';
  const visibleChips = value.slice(0, maxChips);
  const hidden = value.length - visibleChips.length;

  return (
    <div ref={wrapRef} className={`relative w-full ${className}`}>
      <div
        className={`flex w-full min-w-0 flex-wrap items-center gap-1 rounded-md border pe-8 transition-[background-color,border-color,box-shadow] duration-100 ${sizing} ${
          disabled ? 'bg-inset text-graphite-600' : 'bg-surface'
        } ${
          open
            ? 'border-pen-600 ring-2 ring-pen-200'
            : ariaInvalid
              ? 'border-strike-500'
              : 'border-field hover:border-graphite-500 focus-within:border-pen-600 focus-within:ring-2 focus-within:ring-pen-200'
        } ${triggerClassName}`}
      >
        {visibleChips.map((chipValue) => {
          const option = source.optionFor(chipValue);
          const label = option?.label ?? (source.resolving ? t('common.loading') : chipValue);
          return (
            <span
              key={chipValue}
              className="inline-flex max-w-full items-center gap-1 rounded-sm bg-graphite-100 py-0.5 ps-1.5 pe-0.5 text-xs text-ink pointer-coarse:py-0 pointer-coarse:ps-2.5 pointer-coarse:text-sm"
            >
              <span className="truncate">{label}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={t('select.removeValue', { label })}
                onClick={() => {
                  remove(chipValue);
                  triggerRef.current?.focus();
                }}
                className="grid size-4 shrink-0 place-items-center rounded-sm text-graphite-600 hover:bg-graphite-200 hover:text-ink disabled:opacity-40 pointer-coarse:size-8"
              >
                <Icon name="close" size={12} />
              </button>
            </span>
          );
        })}
        {hidden > 0 ? (
          <span className="rounded bg-graphite-100 px-1.5 py-0.5 text-xs text-graphite-600">
            {t('select.moreChosen', { count: hidden })}
          </span>
        ) : null}

        <button
          ref={triggerRef}
          type="button"
          id={id}
          // The select-only combobox pattern, as in SearchableSelect.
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
          className="min-w-[6rem] flex-1 truncate rounded px-1.5 text-start text-graphite-500 outline-none disabled:cursor-not-allowed pointer-coarse:h-8"
        >
          {value.length === 0
            ? (placeholder ?? t('select.placeholder'))
            : t('select.selectedCount', { count: value.length })}
        </button>
      </div>

      <span className="pointer-events-none absolute end-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-graphite-400">
        {loading || source.resolving ? <Spin /> : null}
        <Icon
          name="chevronDown"
          size={16}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </span>

      {name
        ? value.map((chosenValue) => (
            <input key={chosenValue} type="hidden" name={name} value={chosenValue} />
          ))
        : null}

      {open ? (
        <SelectPanel
          anchorRef={wrapRef}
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
          isSelected={(candidate) => chosen.has(candidate)}
          onChoose={toggle}
          onKeyDown={onKeyDown}
          multiple
          minSearchLength={minSearchLength}
          emptyText={emptyText}
          renderOption={renderOption}
          label={ariaLabel}
        />
      ) : null}
    </div>
  );
});
