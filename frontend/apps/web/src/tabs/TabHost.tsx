import React, {
  Component,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useRoutes, type Location } from 'react-router';
import { Button } from '@/components/ui/Button';
import { StatusMessage } from '@/components/ui/StatusMessage';
import { ScreenRefreshProvider } from '@/components/screen/ScreenRefresh';
import { PageSpinner } from '@/layouts/FullPageStatus';
import { backOfficeRoutes } from '@/routes/screens';
import { CurrentTabContext } from './hooks';
import { panelId } from './TabStrip';
import { useTabs, type OpenTab } from './TabsContext';

/**
 * The page area's padding. FormActions' sticky offset mirrors the bottom value: change them together.
 * Where that bar stands, a field reached with Tab is scrolled clear of it.
 */
const PANEL =
  'relative h-full overflow-auto overscroll-contain px-4 py-5 outline-none has-[[data-action-bar]]:scroll-pb-28 sm:px-6 sm:has-[[data-action-bar]]:scroll-pb-20 lg:px-8 lg:py-6';

/**
 * Renders every open tab and hides all but the active one.
 *
 * <para>
 * This is what tabs are for. A router unmounts the page you leave, so a
 * filtered grid, a half-filled document and the scroll position are thrown
 * away and rebuilt, with another round trip, when you come back. Here each
 * visited tab stays mounted — hidden with the `hidden` attribute — until it is
 * closed.
 * </para>
 * <para>
 * Each tab renders the BackOffice routes against ITS OWN location, so a page
 * in a background tab still reads its own `:id` and query from `useParams` and
 * `useSearchParams`; navigating from any tab moves the one address bar.
 * </para>
 */
export function TabHost({ fallback }: { fallback: React.ReactNode }) {
  const { tabs, pendingTab, activeId } = useTabs();

  // One keyed list, the not-yet-registered tab last: when it is registered its
  // panel keeps its key, so the screen is not mounted a second time.
  const shown = tabs.filter((tab) => tab.visited || tab.id === activeId);
  const panels = [...shown, ...(pendingTab ? [pendingTab] : [])].map((tab) => (
    <TabPanel key={`${tab.id}#${tab.generation}`} tab={tab} active={tab.id === activeId} />
  ));
  const activeIsTab = pendingTab !== null || tabs.some((tab) => tab.id === activeId);

  return (
    <>
      {panels}
      {/* An address that opens no tab — a 403 or a 404 — shows the shell's own page. */}
      {activeIsTab ? null : (
        <section className={PANEL}>
          <Suspense fallback={<PageSpinner />}>{fallback}</Suspense>
        </section>
      )}
    </>
  );
}

function TabPanel({ tab, active }: { tab: OpenTab; active: boolean }) {
  const live = useLocation();
  // A background tab keeps the location it last had, so nothing in it re-renders
  // for another tab's navigation.
  // (Stored while rendering — React's pattern for remembering a previous value.)
  const [last, setLast] = useState<Location>(live);
  if (active && last !== live) setLast(live);
  const element = useRoutes(backOfficeRoutes, active ? live : last);

  // Hiding a panel drops its scroll position; put it back when the tab returns.
  const panel = useRef<HTMLElement>(null);
  const scrollTop = useRef(0);
  useLayoutEffect(() => {
    if (active && panel.current) panel.current.scrollTop = scrollTop.current;
  }, [active]);

  return (
    <section
      ref={panel}
      id={panelId(tab.id)}
      role="tabpanel"
      aria-labelledby={`tab-${panelId(tab.id)}`}
      hidden={!active}
      tabIndex={-1}
      onScroll={(event) => {
        if (active) scrollTop.current = event.currentTarget.scrollTop;
      }}
      className={PANEL}
    >
      <CurrentTabContext.Provider value={tab.id}>
        <ScreenRefreshProvider>
          <TabErrorBoundary>
            <Suspense fallback={<PageSpinner />}>{element}</Suspense>
          </TabErrorBoundary>
        </ScreenRefreshProvider>
      </CurrentTabContext.Provider>
    </section>
  );
}

/** One broken screen shows its own error; the other tabs carry on. */
class TabErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override render() {
    return this.state.error ? (
      <TabCrashed onRetry={() => this.setState({ error: null })} />
    ) : (
      this.props.children
    );
  }
}

function TabCrashed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <StatusMessage
      alert
      title={t('tabs.crashTitle')}
      actions={<Button onClick={onRetry}>{t('common.retry')}</Button>}
    >
      {t('tabs.crashBody')}
    </StatusMessage>
  );
}
