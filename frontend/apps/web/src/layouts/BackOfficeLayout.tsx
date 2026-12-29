import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useOutlet } from 'react-router';
import { ClinicStatusBanner, TrialNote } from '@/components/ClinicStatusBanner';
import { SupportBanner } from '@/components/SupportBanner';
import { IconButton } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { LabNotices } from '@/features/laboratory/components/LabNotices';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from '@/routes/access';
import { TabHost } from '@/tabs/TabHost';
import { TabStrip } from '@/tabs/TabStrip';
import { TabsProvider } from '@/tabs/TabsContext';
import { MenuButton, UnsavedScreens } from '@/tabs/UnsavedScreens';
import { ClinicBrand } from './backoffice/ClinicBrand';
import { PatientSearch } from './backoffice/PatientSearch';
import { SidebarNav } from './backoffice/SidebarNav';
import { UserMenu } from './backoffice/UserMenu';

/**
 * The BackOffice shell (docs/05 §1): the sidebar, which holds everything that is the
 * same on every screen (the clinic, the patient search, the menu, the account), and
 * beside it the open screens as tabs over the active screen. There is no top bar: the
 * height belongs to the work. A phone has one short bar, and the sidebar as a drawer.
 *
 * Exactly the window and never taller: each tab's panel scrolls, not the
 * document, so nothing a page renders can slide the shell out from under the
 * sidebar. Lazy-loaded as its own chunk.
 */
export default function BackOfficeLayout() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { pathname } = useLocation();
  // What the route tree has for a path that opens no tab: a 403 or a 404.
  const outlet = useOutlet();
  // The small-screen menu is open for the page it was opened on: any navigation closes it.
  const [drawer, setDrawer] = useState<{ on: string; search: boolean } | null>(null);
  const navOpen = drawer?.on === pathname;
  const business = user?.settings?.business?.name ?? t('app.name');
  const subscription = can(ROUTES.subscription.permission)
    ? { subscriptionPath: ROUTES.subscription.path }
    : {};

  return (
    <TabsProvider>
      <div className="relative flex h-dvh overflow-hidden bg-paper text-ink">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg"
        >
          {t('app.skipToContent')}
        </a>

        <aside className="relative z-30 hidden w-[15rem] shrink-0 flex-col border-e border-rule bg-frame lg:flex">
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 ps-4 pe-2.5">
            <ClinicBrand name={business} />
            <LabNotices align="start" />
          </div>
          <div className="shrink-0 px-3 pt-1 pb-2">
            <PatientSearch />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            <SidebarNav />
          </div>
          <div className="shrink-0 border-t border-rule p-2">
            <TrialNote {...subscription} />
            <UserMenu />
          </div>
        </aside>

        {navOpen ? (
          <Drawer
            title={business}
            side="start"
            size="xs"
            onClose={() => setDrawer(null)}
            footer={
              <div className="-mx-3 -my-1 flex-1">
                <TrialNote {...subscription} />
                <UserMenu />
              </div>
            }
          >
            {/* Opened for the menu, the cursor stays out of the search field: a phone would raise its keyboard. */}
            <div
              tabIndex={-1}
              data-autofocus={drawer.search ? undefined : ''}
              className="-mx-3 outline-none"
            >
              <div className="px-1 pb-3">
                <PatientSearch startHere={drawer.search} />
              </div>
              <UnsavedScreens onOpen={() => setDrawer(null)} />
              <SidebarNav onNavigate={() => setDrawer(null)} />
            </div>
          </Drawer>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <SupportBanner />
          <ClinicStatusBanner {...subscription} />
          <header className="relative z-30 flex h-13 shrink-0 items-center gap-1 border-b border-rule bg-frame ps-1.5 pe-2 lg:hidden">
            <MenuButton onClick={() => setDrawer({ on: pathname, search: false })} />
            <div className="min-w-0 flex-1">
              <ClinicBrand name={business} />
            </div>
            <LabNotices />
            <IconButton
              icon="search"
              label={t('topbar.search')}
              onClick={() => setDrawer({ on: pathname, search: true })}
            />
          </header>
          <TabStrip />
          <main
            id="main"
            tabIndex={-1}
            className="relative min-h-0 flex-1 overflow-hidden outline-none"
          >
            <TabHost fallback={outlet} />
          </main>
        </div>
      </div>
    </TabsProvider>
  );
}
