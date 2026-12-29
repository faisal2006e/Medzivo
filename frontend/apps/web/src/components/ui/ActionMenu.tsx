import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTouchScreen } from '@/hooks/useMediaQuery';
import { isRtl } from '@/i18n';
import { IconButton } from './Button';
import type { IconName } from './Icon';

export interface ActionMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  /** Destructive: drawn in the strike tone. */
  danger?: boolean;
  disabled?: boolean;
  /** A rule above the item, to set a destructive action apart. */
  separated?: boolean;
  /** Where one is now, in a list of places: the menu opens on it. */
  current?: boolean;
}

export interface ActionMenuProps {
  /** The trigger's accessible name — say whose actions: "Actions for Soft drinks". */
  label: string;
  items: ActionMenuItem[];
  icon?: IconName;
  size?: 'sm' | 'md';
  /** On the button: where it stands among its neighbours. */
  className?: string;
}

/** The menu's enabled items, in order. */
function itemsOf(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
}

/**
 * A row's "more actions" menu, per the WAI-ARIA menu-button pattern: arrows,
 * Home and End move between items, Escape closes it and returns to the button
 * (without closing a dialog it sits in), Tab moves on, a click outside closes
 * it. Words only: no icons. Portalled and positioned against the window, so a scrolling tree or a
 * card's clipped edge never cuts it off.
 */
export function ActionMenu({
  label,
  items,
  icon = 'dots',
  size = 'sm',
  className,
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const touch = useTouchScreen();

  const close = (refocus: boolean) => {
    setOpen(false);
    setPosition(null);
    if (refocus) buttonRef.current?.focus();
  };

  // Placed before paint, below the button (above it when there is no room),
  // aligned to the button's end edge and kept inside the window.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = buttonRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      const rect = button.getBoundingClientRect();
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const below = window.innerHeight - rect.bottom;
      const above = below < height + 8 && rect.top > below;
      // A menu longer than the window starts at its top and scrolls.
      const top = above
        ? Math.max(8, rect.top - height - 4)
        : Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8));
      const start = isRtl() ? rect.left : rect.right - width;
      // In a drawer or a dialog it stays over that, not over the page behind.
      const panel = button.closest('[role="dialog"]')?.getBoundingClientRect();
      const from = Math.max(8, (panel?.left ?? 0) + 8);
      const to = Math.min(window.innerWidth, panel?.right ?? window.innerWidth) - width - 8;
      setPosition({ top, left: Math.max(from, Math.min(start, to)) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // Focus moves in once the menu is placed.
  const placed = position !== null;
  useEffect(() => {
    if (!placed) return;
    const list = itemsOf(menuRef.current);
    (list.find((item) => item.ariaCurrent === 'true') ?? list[0])?.focus();
  }, [placed]);

  useEffect(() => {
    // Under a finger the sheet behind the menu takes that tap: it must not open the record it lands on.
    if (!open || touch) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
      setPosition(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, touch]);

  const onMenuKey = (event: React.KeyboardEvent) => {
    const list = itemsOf(menuRef.current);
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list[(index + 1) % list.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      list[(index - 1 + list.length) % list.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      list[list.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      // Stopped here, or the dialog this sits in closes on the same key.
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    <>
      <IconButton
        ref={buttonRef}
        icon={icon}
        size={size}
        label={label}
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {open && touch
        ? createPortal(
            <div
              aria-hidden
              data-menu-sheet
              className="fixed inset-0 z-[54]"
              onClick={(event) => {
                // A click bubbles through the portal, to whatever holds the menu.
                event.stopPropagation();
                close(false);
              }}
            />,
            document.body,
          )
        : null}
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              tabIndex={-1}
              aria-label={label}
              onKeyDown={onMenuKey}
              dir={isRtl() ? 'rtl' : 'ltr'}
              style={{ top: position?.top ?? -9999, left: position?.left ?? -9999 }}
              className="animate-fade-in fixed z-[55] max-h-[calc(100vh-1rem)] min-w-48 overflow-x-hidden overflow-y-auto rounded-lg border border-rule bg-surface py-1 shadow-lg"
            >
              {items.map((item) => (
                <React.Fragment key={item.key}>
                  {item.separated ? <hr className="my-1 border-rule-subtle" /> : null}
                  <button
                    role="menuitem"
                    type="button"
                    tabIndex={-1}
                    disabled={item.disabled}
                    aria-current={item.current || undefined}
                    onClick={() => {
                      close(true);
                      item.onSelect();
                    }}
                    className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-start text-sm outline-none hover:bg-graphite-100 focus:bg-graphite-100 disabled:opacity-45 pointer-coarse:py-3 ${
                      item.danger
                        ? 'text-strike-700'
                        : item.current
                          ? 'font-medium text-ink'
                          : 'text-graphite-800'
                    }`}
                  >
                    {item.label}
                  </button>
                </React.Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
