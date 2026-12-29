import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router';
import { useHost } from '@/app/host';
import { Icon } from '@/components/ui/Icon';
import { useAuth } from '@/hooks/useAuth';
import {
  filterNavigation,
  findActiveNavItem,
  isNavGroup,
  NAVIGATION,
  type NavGroup,
  type NavItem,
} from '@/routes/navigation';

const OPEN_KEY = 'medicore.nav.open';

function readOpen(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as unknown;
    return new Set(
      Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

function writeOpen(keys: Set<string>): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...keys]));
  } catch {
    /* A preference, not data. */
  }
}

/**
 * The navigation, filtered to what this user may open (groups left empty
 * disappear). The day's work comes first, always in view; what is set up once is
 * folded into groups below a rule, which remember per browser whether they are
 * open. The group holding the current page opens itself when you arrive there.
 */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { mode } = useHost();
  const { pathname } = useLocation();
  const entries = filterNavigation(NAVIGATION, can, { manyClinics: mode === 'multi' });
  const active = findActiveNavItem(entries, pathname);
  const [openGroups, setOpenGroups] = useState<Set<string>>(readOpen);
  const navRef = useRef<HTMLElement>(null);

  // Arriving in a closed group opens it; closing it again while there is allowed.
  // (Only a click is remembered: the page you are on reopens its group anyway.)
  const activeGroup = active?.group?.key ?? null;
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (openedFor !== activeGroup) {
    setOpenedFor(activeGroup);
    if (activeGroup && !openGroups.has(activeGroup)) {
      setOpenGroups(new Set(openGroups).add(activeGroup));
    }
  }

  // The item you are on may be below the fold of a long menu.
  const activeKey = active?.item.key;
  useEffect(() => {
    if (!activeKey) return;
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [activeKey]);

  const toggle = (key: string) => {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeOpen(next);
      return next;
    });
  };
  const firstGroup = entries.find(isNavGroup)?.key;

  return (
    <nav ref={navRef} aria-label={t('nav.mainNavigation')} className="space-y-px">
      {entries.map((entry) =>
        isNavGroup(entry) ? (
          <NavGroupBlock
            key={entry.key}
            group={entry}
            divided={entry.key === firstGroup && entries[0] !== entry}
            open={openGroups.has(entry.key)}
            onToggle={() => toggle(entry.key)}
            activeKey={active?.item.key}
            onNavigate={onNavigate}
          />
        ) : (
          <NavItemLink
            key={entry.key}
            item={entry}
            current={active?.item.key === entry.key}
            onNavigate={onNavigate}
          />
        ),
      )}
    </nav>
  );
}

/** One line of the menu, whether it is a page or a group. */
const ROW =
  'flex w-full items-center gap-2.5 rounded-md px-2 py-[7px] text-sm text-graphite-800 ' +
  'transition-colors duration-100 hover:bg-graphite-200/60 hover:text-ink pointer-coarse:py-2.5';

function NavGroupBlock({
  group,
  divided,
  open,
  onToggle,
  activeKey,
  onNavigate,
}: {
  group: NavGroup;
  /** The rule between the day's work and the rest. */
  divided: boolean;
  open: boolean;
  onToggle: () => void;
  activeKey: string | undefined;
  onNavigate: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const listId = useId();

  return (
    <div className={divided ? 'mt-3 border-t border-rule pt-3' : undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className={ROW}
      >
        <Icon name={group.icon} className="text-graphite-500" />
        <span className="flex-1 truncate text-start">{t(group.label)}</span>
        <Icon
          name="chevronRight"
          size={14}
          className={`text-graphite-500 ${open ? 'rotate-90 rtl:-rotate-90' : ''}`}
        />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 space-y-px">
        {group.children.map((child) => (
          <li key={child.key}>
            <NavItemLink
              item={child}
              current={child.key === activeKey}
              onNavigate={onNavigate}
              nested
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function NavItemLink({
  item,
  current,
  onNavigate,
  nested = false,
}: {
  item: NavItem;
  current: boolean;
  onNavigate: (() => void) | undefined;
  nested?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      aria-current={current ? 'page' : undefined}
      className={`${ROW} ${current ? 'bg-pen-100 font-medium text-pen-800' : ''}`}
    >
      {/* Under a group the words line up with the group's own; a second column of icons told nobody anything. */}
      {nested ? (
        <span aria-hidden className="w-4 shrink-0" />
      ) : (
        <Icon name={item.icon} className={current ? 'text-pen-700' : 'text-graphite-500'} />
      )}
      <span className="truncate">{t(item.label)}</span>
    </NavLink>
  );
}
