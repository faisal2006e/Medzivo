import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/hooks/useAuth';
import type { TranslationKey } from '@/i18n';
import { ROUTES } from '@/routes/access';
import { normalisePath, screenForPath } from '@/routes/screens';

export interface OpenTab {
  /** The normalised pathname — also the tab's identity: one tab per screen and record. */
  id: string;
  /** The screen's label until the page names the tab. */
  title: TranslationKey;
  /** The page's own name for the tab ("PRD-000012 Cola 1.5L", "ADJ-000005"). */
  label?: string;
  /** The query string the tab last had, restored when it is reopened. */
  search: string;
  /** The dashboard stays; everything else can be closed. */
  closable: boolean;
  /**
   * Whether the tab has been looked at. A restored workspace mounts a screen
   * only when it is first opened — not all of them at sign-in — and a mounted
   * screen then stays mounted until its tab closes. That is the keep-alive.
   */
  visited: boolean;
  /** Bumped to start the screen again (a link with a new query to an untouched tab). */
  generation: number;
}

interface TabsValue {
  tabs: OpenTab[];
  /** The screen the address opens that is not in `tabs` yet (it is by the next render). */
  pendingTab: OpenTab | null;
  activeId: string;
  dirtyIds: ReadonlySet<string>;
  /** Focuses an open tab (with the query it had), or opens a path. */
  open: (id: string) => void;
  /** Closes a tab — asking first when it has unsaved changes. */
  requestClose: (id: string) => void;
  closeOthers: (id: string) => void;
  closeAll: () => void;
  setLabel: (id: string, label: string) => void;
  setDirty: (id: string, dirty: boolean) => void;
}

const TabsContext = createContext<TabsValue | null>(null);

const STORAGE_KEY = 'medicore.tabs';
const DASHBOARD = ROUTES.dashboard.path;

/** Navigation state marking a switch from the tab strip (which must never restart a screen). */
interface TabNavigationState {
  tabSwitch?: boolean;
}

/**
 * The open screens, with the address bar as the source of truth.
 *
 * <para>
 * The ACTIVE tab is simply the current location, and the tab list is the set
 * of paths kept alive beside it. Opening a tab is a navigation and closing one
 * navigates to its neighbour, so deep links, the back button and a refresh that
 * lands where you were all keep working — the tabs add what routing alone
 * cannot: leaving a screen without discarding it (the approach and much of the
 * wording follow NewSchoolSystems' workspace tabs).
 * </para>
 * <para>
 * A REPLACE navigation from one open tab to another path — a new document
 * saved and shown as the record — takes over that tab instead of leaving the
 * finished form open beside it.
 * </para>
 */
export function TabsProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const userId = user?.id ?? null;
  const activeId = normalisePath(location.pathname);

  const toTab = useCallback(
    (path: string, search: string, visited: boolean): OpenTab | null => {
      const id = normalisePath(path);
      const screen = screenForPath(id);
      // A screen the user may not open is neither opened nor restored: a revoked
      // permission drops the tab instead of leaving a shell where a screen was.
      if (!screen || !can(ROUTES[screen.key].permission)) return null;
      return {
        id,
        title: screen.title,
        search,
        closable: id !== DASHBOARD,
        visited,
        generation: 0,
      };
    },
    [can],
  );

  const [tabs, setTabs] = useState<OpenTab[]>(() => {
    const dashboard = toTab(DASHBOARD, '', false);
    return dashboard ? [dashboard] : [];
  });
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingClose, setPendingClose] = useState<{ ids: string[]; keep?: string } | null>(null);

  // ── persistence ────────────────────────────────────────────────────────────

  /*
   * Restored once per user, from this browser. Keyed by user id because a computer
   * or back-office PC is shared: whoever signs in next must not inherit the
   * previous person's open records.
   */
  const restoredFor = useRef<number | null>(null);
  useEffect(() => {
    if (userId === null || restoredFor.current === userId) return;
    restoredFor.current = userId;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        userId?: number;
        tabs?: Array<{ id: string; search?: string; label?: string }>;
      };
      if (saved.userId !== userId || !Array.isArray(saved.tabs)) return;
      setTabs((current) => {
        const known = new Set(current.map((tab) => tab.id));
        const reopened = saved
          .tabs!.filter(
            (entry) => typeof entry?.id === 'string' && !known.has(normalisePath(entry.id)),
          )
          .map((entry) => {
            const tab = toTab(
              entry.id,
              typeof entry.search === 'string' ? entry.search : '',
              false,
            );
            // The record's own name ("PO-000007"), until its page names the tab again.
            return tab && typeof entry.label === 'string' && entry.label.trim() !== ''
              ? { ...tab, label: entry.label.slice(0, 200) }
              : tab;
          })
          .filter((tab): tab is OpenTab => tab !== null);
        return reopened.length > 0 ? [...current, ...reopened] : current;
      });
    } catch {
      // An unreadable entry is not worth failing a sign-in over: start with a clean strip.
    }
  }, [userId, toTab]);

  useEffect(() => {
    if (userId === null) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          userId,
          tabs: tabs
            .filter((tab) => tab.closable)
            .map(({ id, search, label }) => ({ id, search, ...(label ? { label } : {}) })),
        }),
      );
    } catch {
      // Private browsing or a full quota: losing the restore is fine; failing the render is not.
    }
  }, [tabs, userId]);

  // ── following the address bar ─────────────────────────────────────────────

  /*
   * A page names its tab as soon as it knows what it shows. For a record already
   * in the cache — one just saved, then shown — that is its very first effect,
   * which runs before the effect below has registered the tab: the name waits
   * here and is given to the tab as it opens.
   */
  const labels = useRef(new Map<string, string>());

  const previousActive = useRef<string | null>(null);
  useEffect(() => {
    const from = previousActive.current;
    previousActive.current = activeId;
    const search = location.search;
    const fromStrip = (location.state as TabNavigationState | null)?.tabSwitch === true;
    const dirty = dirtyIds;

    // A REPLACE away from an open tab means that tab is finished — a saved form
    // showing its record, or going back to its list: it gives way to the destination.
    const replacing = navigationType === 'REPLACE' && from !== null && from !== activeId;

    setTabs((current) => {
      const finished = replacing ? current.findIndex((tab) => tab.id === from && tab.closable) : -1;
      const existing = current.find((tab) => tab.id === activeId);
      if (existing) {
        const remaining =
          finished >= 0 ? current.filter((_, index) => index !== finished) : current;
        // A link that asks for something new (`?lowStock=true`, `?type=stockTake`)
        // starts an untouched screen again so it applies; unsaved work is never thrown away. So does
        // the same link pressed again on another screen: what it asked for may have been cleared since.
        const again = navigationType === 'PUSH' && from !== activeId;
        const restart =
          !fromStrip &&
          search !== '' &&
          (search !== existing.search || again) &&
          !dirty.has(existing.id);
        if (existing.visited && !restart && existing.search === search) return remaining;
        return remaining.map((tab) =>
          tab.id === activeId
            ? {
                ...tab,
                visited: true,
                search,
                generation: restart ? tab.generation + 1 : tab.generation,
              }
            : tab,
        );
      }

      const created = toTab(activeId, search, true);
      if (!created) return current;
      const label = labels.current.get(activeId);
      const opened = label ? { ...created, label } : created;
      // The destination takes the finished tab's place in the strip.
      return finished >= 0
        ? current.map((tab, index) => (index === finished ? opened : tab))
        : [...current, opened];
    });

    if (replacing && from) {
      setDirtyIds((current) => {
        if (!current.has(from)) return current;
        const next = new Set(current);
        next.delete(from);
        return next;
      });
    }
    // `dirtyIds` is read, not followed: a tab turning dirty must not re-run the navigation logic.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, location.search, location.state, navigationType, toTab]);

  // The tab the address opens, before the effect above registers it: rendering it
  // at once means a new screen mounts once, in its own panel, not twice.
  const pendingTab = useMemo(
    () => (tabs.some((tab) => tab.id === activeId) ? null : toTab(activeId, location.search, true)),
    [tabs, activeId, location.search, toTab],
  );

  // ── opening and closing ───────────────────────────────────────────────────

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const open = useCallback(
    (id: string) => {
      const target = normalisePath(id);
      const leaving = normalisePath(window.location.pathname);
      if (target === leaving) return;
      // The grid writes its filters into the address without telling the router, so
      // the query of the tab being left is read from the address bar itself.
      const liveSearch = window.location.search;
      setTabs((current) =>
        current.map((tab) =>
          tab.id === leaving && tab.search !== liveSearch ? { ...tab, search: liveSearch } : tab,
        ),
      );
      const search = tabsRef.current.find((tab) => tab.id === target)?.search ?? '';
      navigate(`${target}${search}`, { state: { tabSwitch: true } satisfies TabNavigationState });
    },
    [navigate],
  );

  const forget = useCallback((ids: readonly string[]) => {
    const removing = new Set(ids);
    for (const id of removing) labels.current.delete(id);
    setDirtyIds((current) => {
      if (![...removing].some((id) => current.has(id))) return current;
      return new Set([...current].filter((id) => !removing.has(id)));
    });
    setTabs((current) => current.filter((tab) => !removing.has(tab.id) || !tab.closable));
  }, []);

  /**
   * Closing the active tab moves to its left-hand neighbour — what the user was
   * looking at before, and a quick close-close-close does not jump around —
   * or to the tab the user chose to keep ("Close others").
   */
  const closeAndFollow = useCallback(
    (ids: readonly string[], keep?: string) => {
      const current = tabsRef.current;
      const closingActive = ids.includes(activeId);
      const index = current.findIndex((tab) => tab.id === activeId);
      const survivor = closingActive
        ? (current.find((tab) => tab.id === keep) ??
          current
            .slice(0, Math.max(index, 0))
            .toReversed()
            .find((tab) => !ids.includes(tab.id)) ??
          current.slice(index + 1).find((tab) => !ids.includes(tab.id)) ??
          null)
        : null;
      forget(ids);
      if (closingActive) {
        if (survivor)
          navigate(`${survivor.id}${survivor.search}`, {
            state: { tabSwitch: true } satisfies TabNavigationState,
          });
        else navigate('/', { replace: true });
      }
    },
    [activeId, forget, navigate],
  );

  const guard = useCallback(
    (ids: readonly string[], keep?: string) => {
      const closable = ids.filter((id) => tabsRef.current.find((tab) => tab.id === id)?.closable);
      if (closable.length === 0) return;
      // One question for a batch, not one per tab.
      if (closable.some((id) => dirtyIds.has(id))) {
        setPendingClose({ ids: closable, ...(keep ? { keep } : {}) });
        return;
      }
      closeAndFollow(closable, keep);
    },
    [dirtyIds, closeAndFollow],
  );

  const requestClose = useCallback((id: string) => guard([id]), [guard]);
  const closeOthers = useCallback(
    (id: string) =>
      guard(
        tabsRef.current.filter((tab) => tab.id !== id).map((tab) => tab.id),
        id,
      ),
    [guard],
  );
  const closeAll = useCallback(() => guard(tabsRef.current.map((tab) => tab.id)), [guard]);

  const setLabel = useCallback((id: string, label: string) => {
    labels.current.set(id, label);
    setTabs((current) =>
      current.map((tab) => (tab.id === id && tab.label !== label ? { ...tab, label } : tab)),
    );
  }, []);

  const setDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((current) => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  /*
   * The browser's own warning for the one close we do not control: the browser
   * tab. A half-entered adjustment lost to an accidental Ctrl-W is exactly what
   * the in-app question exists to prevent.
   */
  useEffect(() => {
    if (dirtyIds.size === 0) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirtyIds]);

  const value = useMemo<TabsValue>(
    () => ({
      tabs,
      pendingTab,
      activeId,
      dirtyIds,
      open,
      requestClose,
      closeOthers,
      closeAll,
      setLabel,
      setDirty,
    }),
    [
      tabs,
      pendingTab,
      activeId,
      dirtyIds,
      open,
      requestClose,
      closeOthers,
      closeAll,
      setLabel,
      setDirty,
    ],
  );

  const pendingDirty = pendingClose?.ids.filter((id) => dirtyIds.has(id)).length ?? 0;

  return (
    <TabsContext.Provider value={value}>
      {children}
      {pendingClose ? (
        <ConfirmDialog
          title={t('tabs.unsavedTitle', { count: pendingDirty })}
          description={t('tabs.unsavedBody', { count: pendingDirty })}
          confirmLabel={t('tabs.discard')}
          onConfirm={() => {
            closeAndFollow(pendingClose.ids, pendingClose.keep);
            setPendingClose(null);
          }}
          onClose={() => setPendingClose(null)}
        />
      ) : null}
    </TabsContext.Provider>
  );
}

export function useTabs(): TabsValue {
  const value = useContext(TabsContext);
  if (!value) throw new Error('useTabs must be used inside <TabsProvider>');
  return value;
}

/** The tabs, when there are any — pages rendered outside the BackOffice (tests, the portal) get null. */
export function useOptionalTabs(): TabsValue | null {
  return useContext(TabsContext);
}
