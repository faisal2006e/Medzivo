import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Icon } from '@/components/ui/Icon';
import { useTabs, type OpenTab } from './TabsContext';

/** The DOM id of a tab's panel, shared by the strip (aria-controls) and the host. */
export function panelId(tabId: string): string {
  return `tabpanel-${tabId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

/**
 * The open screens, as a row of tabs along the top. Not on a phone, where the menu
 * and the way back on each record do the job in less height.
 *
 * Each tab is a pair of buttons — the tab itself and its close control — so
 * nothing interactive nests inside a `role="tab"`. A tab with unsaved changes
 * shows a dot in the close slot, which turns into the × on hover. Middle-click
 * closes, as in every browser; right-click offers Close, Close others and
 * Close all. When they no longer fit, a list of them all stands at the end.
 */
export function TabStrip() {
  const { t } = useTranslation();
  const { tabs, activeId, dirtyIds, open, requestClose, closeOthers, closeAll } = useTabs();
  const stripRef = useRef<HTMLDivElement>(null);
  const [crowded, setCrowded] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);

  // A tab opened from the sidebar may be off the end of the strip: bring it into view. Again when
  // it has learnt its name ("Consultation" becomes "CON-000003, Muhammad Usman"), which is longer.
  const activeLabel = tabs.find((tab) => tab.id === activeId)?.label;
  useEffect(() => {
    if (tabs.length === 0) return;
    const tab = stripRef.current?.querySelector(`[data-tab-id="${CSS.escape(activeId)}"]`);
    tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    // The number of tabs too: after a reload the saved ones arrive after the first render.
    // And the list at the end, which takes its room from the strip when it appears.
  }, [activeId, activeLabel, tabs.length, crowded]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setCrowded(strip.scrollWidth > strip.clientWidth + 1);
    // Told at once, and whenever the window, or a tab's own name, changes the room there is.
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    for (const tab of strip.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [tabs]);

  // The menu takes focus when it opens, and any click elsewhere or a resize closes it.
  const menuRef = useRef<HTMLDivElement>(null);
  // Opened at the pointer, and moved back in where the window ends.
  useLayoutEffect(() => {
    const box = menuRef.current;
    if (!menu || !box) return;
    box.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - box.offsetHeight - 8))}px`;
  }, [menu]);
  useEffect(() => {
    if (!menu) return undefined;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const dismiss = () => setMenu(null);
    window.addEventListener('click', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [menu]);

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      setMenu(null);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus();
  };

  if (tabs.length === 0) return null;

  const label = (tab: OpenTab) => tab.label ?? t(tab.title);

  // Arrow keys move between tabs, Home/End jump to the ends (the tablist pattern).
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: tabs.length - 1,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length];
    if (!target) return;
    stripRef.current
      ?.querySelector<HTMLButtonElement>(`[data-tab-id="${CSS.escape(target.id)}"] [role="tab"]`)
      ?.focus();
  };

  const menuTab = menu ? tabs.find((tab) => tab.id === menu.id) : undefined;

  return (
    <div className="flex h-9 shrink-0 items-stretch bg-frame pointer-coarse:h-11 shadow-[inset_0_-1px_0_var(--color-rule)] max-md:hidden">
      <div
        ref={stripRef}
        role="tablist"
        aria-label={t('tabs.label')}
        className="relative flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const dirty = dirtyIds.has(tab.id);
          const text = label(tab);
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="presentation"
              title={text}
              onAuxClick={(event) => {
                if (event.button === 1 && tab.closable) {
                  event.preventDefault();
                  requestClose(tab.id);
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ x: event.clientX, y: event.clientY, id: tab.id });
              }}
              className={`group flex max-w-[14rem] min-w-[6rem] shrink-0 items-center border-e border-rule text-sm transition-colors duration-100 ${
                active
                  ? 'bg-surface text-ink'
                  : 'border-b text-graphite-600 hover:bg-graphite-100 hover:text-ink'
              }`}
            >
              <button
                type="button"
                role="tab"
                id={`tab-${panelId(tab.id)}`}
                aria-selected={active}
                aria-controls={panelId(tab.id)}
                tabIndex={active ? 0 : -1}
                onClick={() => open(tab.id)}
                onKeyDown={(event) => onTabKey(event, index)}
                className={`flex h-full min-w-0 flex-1 items-center gap-2 ps-3.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-pen-500 focus-visible:ring-inset ${
                  !tab.closable ? 'pe-3.5' : active ? 'pe-1' : 'pe-1 pointer-coarse:pe-3.5'
                } ${active ? 'font-medium' : ''}`}
              >
                <span className="truncate">{text}</span>
                {dirty ? <span className="sr-only">, {t('tabs.unsaved')}</span> : null}
              </button>
              {tab.closable ? (
                <button
                  type="button"
                  aria-label={t('tabs.closeTab', { title: text })}
                  onClick={() => requestClose(tab.id)}
                  className={`me-1.5 grid size-5 shrink-0 place-items-center rounded-sm text-graphite-500 pointer-coarse:me-0 pointer-coarse:size-10 hover:bg-graphite-200 hover:text-ink focus-visible:ring-2 focus-visible:ring-pen-500 focus-visible:outline-none ${
                    // Unseen on a touch screen, it would still close the tab it was tapped on.
                    active ? '' : 'pointer-coarse:hidden'
                  }`}
                >
                  {dirty ? (
                    <>
                      <span
                        aria-hidden
                        className="size-[7px] rounded-full bg-flag-500 group-hover:hidden"
                      />
                      <span aria-hidden className="hidden group-hover:block">
                        <Icon name="close" size={14} />
                      </span>
                    </>
                  ) : (
                    <span
                      aria-hidden
                      className={
                        active
                          ? ''
                          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                      }
                    >
                      <Icon name="close" size={14} />
                    </span>
                  )}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {crowded ? (
        <div className="flex shrink-0 items-center border-s border-b border-rule px-0.5">
          <ActionMenu
            label={t('tabs.all', { count: tabs.length })}
            icon="chevronDown"
            items={[
              ...tabs.map((tab) => ({
                key: tab.id,
                label: label(tab),
                current: tab.id === activeId,
                onSelect: () => open(tab.id),
              })),
              // A finger has no right-click on a tab: what that menu does is here too.
              {
                key: 'closeOthers',
                label: t('tabs.closeOthers'),
                separated: true,
                disabled: !tabs.some((tab) => tab.closable && tab.id !== activeId),
                onSelect: () => closeOthers(activeId),
              },
              { key: 'closeAll', label: t('tabs.closeAll'), onSelect: closeAll },
            ]}
          />
        </div>
      ) : null}

      {menu && menuTab ? (
        <div
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label={label(menuTab)}
          className="fixed z-50 min-w-44 rounded-lg border border-rule bg-surface py-1 text-sm shadow-lg"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={onMenuKey}
        >
          <MenuItem
            disabled={!menuTab.closable}
            onSelect={() => {
              requestClose(menu.id);
              setMenu(null);
            }}
          >
            {t('tabs.close')}
          </MenuItem>
          <MenuItem
            disabled={!tabs.some((tab) => tab.closable && tab.id !== menu.id)}
            onSelect={() => {
              closeOthers(menu.id);
              setMenu(null);
            }}
          >
            {t('tabs.closeOthers')}
          </MenuItem>
          <MenuItem
            disabled={!tabs.some((tab) => tab.closable)}
            onSelect={() => {
              closeAll();
              setMenu(null);
            }}
          >
            {t('tabs.closeAll')}
          </MenuItem>
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  children,
  disabled,
  onSelect,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className="block w-full px-3 py-1.5 text-start text-graphite-800 pointer-coarse:py-3 hover:bg-graphite-100 disabled:cursor-default disabled:text-graphite-400 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
