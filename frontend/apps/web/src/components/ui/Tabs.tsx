import React, { useEffect, useId, useRef, useState } from 'react';
import { isRtl } from '@/i18n';
import { Icon } from './Icon';

export interface TabItem {
  id: string;
  label: React.ReactNode;
  content: React.ReactNode;
  disabled?: boolean;
  /** A count or status after the label. */
  badge?: React.ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  /** Controlled selection; omit for uncontrolled with `defaultValue`. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Accessible name of the tab list. */
  label: string;
  /**
   * Keep every panel mounted and hide the others — for a form split into tabs,
   * whose fields must keep their state (and stay registered) while hidden.
   */
  keepMounted?: boolean;
  className?: string;
}

/**
 * Tabs, per the WAI-ARIA pattern: one tab stop for the whole list (roving
 * tabindex), arrows move between tabs — mirrored in RTL — Home/End jump to the
 * ends, and activation follows focus. Panels stay mounted only while selected,
 * so a tab's queries run when it is opened, not when the page is — unless
 * `keepMounted`, which a tabbed form uses so hidden fields keep their state.
 */
export function Tabs({
  items,
  value,
  defaultValue,
  onChange,
  label,
  keepMounted = false,
  className = '',
}: TabsProps) {
  const baseId = useId();
  const [uncontrolled, setUncontrolled] = useState(
    defaultValue ?? items.find((item) => !item.disabled)?.id ?? '',
  );
  const selected = value ?? uncontrolled;
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  // Whether there are tabs past the end of the row: an arrow there says so, as nothing else would.
  const count = items.length;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const look = () => setMore(list.scrollWidth - list.clientWidth - Math.abs(list.scrollLeft) > 8);
    look();
    const observer = new ResizeObserver(look);
    observer.observe(list);
    list.addEventListener('scroll', look, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', look);
    };
  }, [count]);

  // On a phone the list is longer than the window: the chosen tab must not be off its edge.
  useEffect(() => {
    const tab = tabRefs.current.get(selected);
    const list = tab?.parentElement;
    if (!tab || !list || list.scrollWidth <= list.clientWidth) return;
    const [from, to] = [tab.offsetLeft, tab.offsetLeft + tab.offsetWidth];
    if (from < list.scrollLeft || to > list.scrollLeft + list.clientWidth)
      list.scrollLeft = from - (list.clientWidth - tab.offsetWidth) / 2;
  }, [selected]);

  const select = (id: string) => {
    if (value === undefined) setUncontrolled(id);
    onChange?.(id);
  };

  const enabled = items.filter((item) => !item.disabled);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const index = enabled.findIndex((item) => item.id === selected);
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    let next: TabItem | undefined;
    if (event.key === forward) next = enabled[(index + 1) % enabled.length];
    else if (event.key === back) next = enabled[(index - 1 + enabled.length) % enabled.length];
    else if (event.key === 'Home') next = enabled[0];
    else if (event.key === 'End') next = enabled[enabled.length - 1];
    if (!next) return;
    event.preventDefault();
    select(next.id);
    tabRefs.current.get(next.id)?.focus();
  };

  const current = items.find((item) => item.id === selected);

  return (
    <div className={className}>
      <div className="relative">
        <div
          ref={listRef}
          role="tablist"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          // The rule under the tabs is an inset shadow the selected tab's own border
          // paints over — not a border it overlaps with a negative margin, which in a
          // horizontally scrolling list overflows by a pixel and grows a scrollbar.
          className="relative flex gap-5 overflow-x-auto sm:gap-6 shadow-[inset_0_-1px_0_var(--color-rule)] [scrollbar-width:none]"
        >
          {items.map((item) => {
            const isSelected = item.id === selected;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  if (node) tabRefs.current.set(item.id, node);
                  else tabRefs.current.delete(item.id);
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${item.id}`}
                aria-selected={isSelected}
                aria-controls={`${baseId}-panel-${item.id}`}
                tabIndex={isSelected ? 0 : -1}
                disabled={item.disabled}
                onClick={() => select(item.id)}
                className={`inline-flex items-center gap-2 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
                  isSelected
                    ? 'border-pen-600 text-ink'
                    : 'border-transparent text-graphite-600 hover:border-rule-strong hover:text-ink'
                }`}
              >
                {item.label}
                {item.badge ?? null}
              </button>
            );
          })}
        </div>
        {more ? (
          <span
            aria-hidden
            className="pointer-events-none absolute end-0 top-0 bottom-px flex items-center bg-paper ps-1 text-graphite-500"
          >
            <Icon name="chevronRight" size={16} className="rtl:rotate-180" />
          </span>
        ) : null}
      </div>
      {keepMounted ? (
        items.map((item) => (
          <div
            key={item.id}
            role="tabpanel"
            id={`${baseId}-panel-${item.id}`}
            aria-labelledby={`${baseId}-tab-${item.id}`}
            tabIndex={0}
            hidden={item.id !== selected}
            className="pt-5 outline-none"
          >
            {item.content}
          </div>
        ))
      ) : current ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-${current.id}`}
          aria-labelledby={`${baseId}-tab-${current.id}`}
          tabIndex={0}
          className="pt-5 outline-none"
        >
          {current.content}
        </div>
      ) : null}
    </div>
  );
}
