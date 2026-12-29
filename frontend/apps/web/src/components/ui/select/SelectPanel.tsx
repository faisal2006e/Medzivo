import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isRtl } from '@/i18n';
import type { SelectOption } from '@/types/lookup';
import { toApiError } from '@/api/client';
import { Icon } from '../Icon';
import { Spinner } from '../Spinner';
import type { OptionSource } from './useOptionSource';

/**
 * The open panel of a dropdown — shared by the single and multi variants.
 *
 * Portalled to <body> and positioned against the viewport: the forms it lives
 * in scroll inside clipped panels and dialogs, where an absolutely positioned
 * panel would be cut off at their edge. It opens upward when there is no room
 * below, and slides back inside the window when it would overflow an edge.
 */

export const PANEL_MAX_HEIGHT = 320;
const GAP = 4;

export type Row =
  { kind: 'header'; label: string } | { kind: 'option'; option: SelectOption; index: number };

/** Headers interleaved for display; the keyboard only ever lands on options. */
export function buildRows(items: SelectOption[]): Row[] {
  const rows: Row[] = [];
  let group: string | undefined;
  items.forEach((option, index) => {
    if (option.group && option.group !== group) rows.push({ kind: 'header', label: option.group });
    group = option.group;
    rows.push({ kind: 'option', option, index });
  });
  return rows;
}

export interface OptionRenderState {
  active: boolean;
  selected: boolean;
}

interface Position {
  top: number;
  left: number;
  width: number;
  upward: boolean;
}

export interface SelectPanelProps {
  anchorRef: React.RefObject<HTMLElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  searchRef: React.RefObject<HTMLInputElement | null>;
  listRef: React.RefObject<HTMLDivElement | null>;
  listId: string;
  optionId: (index: number) => string;
  size: 'md' | 'sm';
  panelMinWidth?: number | undefined;
  withSearch: boolean;
  /** The control outside the panel is where somebody types: leave the cursor there. */
  keepFocus?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  source: OptionSource;
  active: number;
  onActiveChange: (index: number) => void;
  isSelected: (value: string) => boolean;
  onChoose: (option: SelectOption) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  multiple?: boolean;
  minSearchLength: number;
  emptyText?: string | undefined;
  renderOption?: ((option: SelectOption, state: OptionRenderState) => React.ReactNode) | undefined;
  /** Accessible name of the list: the control's label. */
  label?: string | undefined;
}

export function SelectPanel({
  anchorRef,
  panelRef,
  searchRef,
  listRef,
  listId,
  optionId,
  size,
  panelMinWidth,
  withSearch,
  keepFocus = false,
  query,
  onQueryChange,
  source,
  active,
  onActiveChange,
  isSelected,
  onChoose,
  onKeyDown,
  multiple = false,
  minSearchLength,
  emptyText,
  renderOption,
  label,
}: SelectPanelProps) {
  const { t } = useTranslation();
  const [position, setPosition] = useState<Position | null>(null);
  const rows = buildRows(source.items);

  const place = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const height = Math.min(panelRef.current?.offsetHeight || PANEL_MAX_HEIGHT, PANEL_MAX_HEIGHT);
    const below = window.innerHeight - rect.bottom;
    const upward = below < height + GAP && rect.top > below;
    const width = Math.min(
      Math.max(rect.width, panelMinWidth ?? (size === 'sm' ? 220 : 0)),
      window.innerWidth - 16,
    );
    // Aligned to the control's START edge — the right one in RTL — and never off
    // either edge of the window: a wide panel near the edge slides back inside.
    const start = isRtl() ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(start, window.innerWidth - width - 8));
    setPosition({ top: upward ? rect.top - GAP : rect.bottom + GAP, left, width, upward });
  }, [anchorRef, panelRef, panelMinWidth, size]);

  // Place before paint, then again whenever the panel's own size changes (results
  // arriving, a search narrowing the list) — it may then need to open upward.
  useLayoutEffect(() => {
    place();
    const frame = requestAnimationFrame(place);
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (panelRef.current) resize?.observe(panelRef.current);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
    };
  }, [place, panelRef]);

  useEffect(() => {
    // Capture: the scroll that moves the control is usually a panel's, not the window's.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [place]);

  // Focus moves in once the panel is PLACED (it mounts a render after opening).
  // Until then it waits off-screen rather than `visibility: hidden`: under
  // prefers-reduced-motion the theme gives every property a 0.01ms transition,
  // so a hidden → visible switch is still "hidden" when this effect runs and
  // focus() silently fails.
  const placed = position !== null;
  useEffect(() => {
    if (!placed || keepFocus) return;
    if (withSearch) searchRef.current?.focus();
    else listRef.current?.focus();
  }, [placed, keepFocus, withSearch, searchRef, listRef]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  }, [active, optionId]);

  // Buttons inside the panel pass on only the keys that close it: Enter and
  // Space must still press the button.
  const onButtonKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') onKeyDown(event);
  };

  const onListScroll = () => {
    const list = listRef.current;
    if (!list || !source.hasMore || source.status !== 'idle') return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 48) source.loadMore();
  };

  const trimmed = query.trim();
  const empty =
    source.status === 'idle' && rows.length === 0 ? (
      <p className="px-3 py-5 text-center text-sm text-graphite-500">
        {source.belowMinLength
          ? t('select.minChars', { count: minSearchLength })
          : trimmed
            ? t('select.noMatches', { query: trimmed })
            : (emptyText ?? t('select.empty'))}
      </p>
    ) : null;

  return createPortal(
    // The keyboard is handled on the controls inside (the search box, the list),
    // not on this container: it is a positioning box, not an interactive element.
    <div
      ref={panelRef}
      dir={isRtl() ? 'rtl' : 'ltr'}
      style={{
        top: position ? (position.upward ? undefined : position.top) : -9999,
        bottom: position?.upward ? window.innerHeight - position.top : undefined,
        left: position?.left ?? -9999,
        width: position?.width,
      }}
      className="animate-fade-in fixed z-[55] flex max-h-[320px] flex-col overflow-hidden rounded-lg border border-rule bg-surface shadow-lg"
    >
      {withSearch ? (
        <div className="border-b border-rule-subtle p-2">
          <div className="relative">
            <Icon
              name="search"
              className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-graphite-400"
            />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={onKeyDown}
              role="searchbox"
              aria-label={t('select.search')}
              aria-controls={listId}
              aria-activedescendant={active >= 0 ? optionId(active) : undefined}
              placeholder={t('select.search')}
              autoComplete="off"
              spellCheck={false}
              className="h-8 w-full rounded-md border border-field bg-surface ps-8 pe-7 text-sm text-ink outline-none placeholder:text-graphite-500 focus:border-pen-600 focus:ring-2 focus:ring-pen-200 pointer-coarse:h-10 pointer-coarse:text-md"
            />
            {query ? (
              <button
                type="button"
                aria-label={t('select.clearSearch')}
                onKeyDown={onButtonKey}
                onClick={() => {
                  onQueryChange('');
                  searchRef.current?.focus();
                }}
                className="absolute end-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-graphite-400 hover:text-ink"
              >
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* A custom listbox (WAI-ARIA combobox pattern): a native <select> or <datalist>
          cannot search a server, page, group, or show badges and hints. */}
      <div
        ref={listRef}
        id={listId}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="listbox"
        tabIndex={-1}
        aria-multiselectable={multiple || undefined}
        aria-label={label}
        aria-busy={source.status === 'loading' || source.status === 'loadingMore' || undefined}
        aria-activedescendant={!withSearch && active >= 0 ? optionId(active) : undefined}
        onScroll={onListScroll}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 outline-none"
      >
        {source.status === 'loading' ? (
          <p className="flex items-center justify-center gap-2 px-3 py-5 text-sm text-graphite-500">
            <Spin /> {t('common.loading')}
          </p>
        ) : source.status === 'error' && rows.length === 0 ? (
          <LoadError error={source.error} onRetry={source.retry} onKeyDown={onButtonKey} />
        ) : (
          (empty ??
          rows.map((row) =>
            row.kind === 'header' ? (
              <div
                key={`h:${row.label}`}
                role="presentation"
                className="px-3 pt-2.5 pb-1 text-xs font-medium text-graphite-500"
              >
                {row.label}
              </div>
            ) : (
              <OptionRow
                key={row.option.value}
                id={optionId(row.index)}
                option={row.option}
                active={row.index === active}
                selected={isSelected(row.option.value)}
                multiple={multiple}
                onChoose={onChoose}
                onHover={() => {
                  if (!row.option.disabled) onActiveChange(row.index);
                }}
                renderOption={renderOption}
              />
            ),
          ))
        )}

        {source.status === 'loadingMore' ? (
          <p
            role="presentation"
            className="flex items-center justify-center gap-2 px-3 py-2 text-xs text-graphite-500"
          >
            <Spin /> {t('select.loadingMore')}
          </p>
        ) : source.status === 'error' && rows.length > 0 ? (
          <LoadError error={source.error} onRetry={source.retry} onKeyDown={onButtonKey} compact />
        ) : source.hasMore ? (
          <p role="presentation" className="px-3 py-2 text-center text-xs text-graphite-500">
            {source.async ? t('select.moreAsync') : t('select.more', { count: source.remaining })}
          </p>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

function OptionRow({
  id,
  option,
  active,
  selected,
  multiple,
  onChoose,
  onHover,
  renderOption,
}: {
  id: string;
  option: SelectOption;
  active: boolean;
  selected: boolean;
  multiple: boolean;
  onChoose: (option: SelectOption) => void;
  onHover: () => void;
  renderOption?: ((option: SelectOption, state: OptionRenderState) => React.ReactNode) | undefined;
}) {
  const { t } = useTranslation();
  return (
    // An option of the custom listbox: reached with aria-activedescendant, so it
    // takes focus only programmatically (tabIndex -1), never from Tab.
    <div
      id={id}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      aria-disabled={option.disabled || undefined}
      // mousedown, not click: the search box would lose focus first, and a click
      // can land after the list has re-rendered under the pointer.
      onMouseDown={(event) => {
        event.preventDefault();
        onChoose(option);
      }}
      onMouseEnter={onHover}
      className={`mx-1 flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm pointer-coarse:min-h-10 ${
        option.disabled
          ? 'cursor-not-allowed text-graphite-400'
          : active
            ? 'bg-graphite-100 text-ink'
            : 'text-graphite-800'
      }`}
    >
      {multiple ? (
        <span
          aria-hidden
          className={`grid size-4 shrink-0 place-items-center rounded-sm border ${
            selected ? 'border-pen-600 bg-pen-600 text-white' : 'border-graphite-400 bg-surface'
          }`}
        >
          {selected ? <Icon name="check" size={12} strokeWidth={2} /> : null}
        </span>
      ) : null}
      {renderOption ? (
        <span className="min-w-0 flex-1">{renderOption(option, { active, selected })}</span>
      ) : (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate">
              {option.label || (
                <span className="text-graphite-500 italic">{t('select.unnamed')}</span>
              )}
            </span>
            {option.hint ? (
              <span className="block truncate text-xs text-graphite-500">{option.hint}</span>
            ) : null}
          </span>
          {option.badge ? <OptionBadge text={option.badge} /> : null}
        </>
      )}
      {!multiple && selected ? (
        <Icon name="check" size={14} className="shrink-0 text-pen-600" />
      ) : null}
    </div>
  );
}

function LoadError({
  error,
  onRetry,
  onKeyDown,
  compact,
}: {
  error: unknown;
  onRetry: () => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="presentation"
      className={`px-3 text-center text-xs text-strike-700 ${compact ? 'py-2' : 'py-4'}`}
    >
      <p>{error ? toApiError(error).message : t('select.loadFailed')}</p>
      <button
        type="button"
        onKeyDown={onKeyDown}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onRetry}
        className="mt-1 font-medium text-pen-700 hover:underline"
      >
        {t('common.retry')}
      </button>
    </div>
  );
}

export function OptionBadge({ text }: { text: string }) {
  return (
    <span className="shrink-0 text-xs text-graphite-500 tabular-nums">
      {text}
    </span>
  );
}

export function Spin() {
  return <Spinner size={14} />;
}
