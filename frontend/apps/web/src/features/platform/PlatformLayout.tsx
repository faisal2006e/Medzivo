import { Suspense, useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Drawer } from '@/components/ui/Drawer';
import { MedzivoLogo } from '@/components/brand/MedzivoLogo';
import { Icon } from '@/components/ui/Icon';
import type { TranslationKey } from '@/i18n';
import { PageSpinner } from '@/layouts/FullPageStatus';
import { DEFAULT_REGIONAL, applyFormatSettings, formatSettingsFromRegional } from '@/utils/format';
import { platformApi, platformKeys } from './api';
import { usePlatformAuth } from './PlatformAuth';

interface PlatformNavItem {
  to: string;
  label: TranslationKey;
}

/** The clinics and what they owe come first; how Medzivo itself is run is under a heading of its own. */
const NAV: { heading?: TranslationKey; items: PlatformNavItem[] }[] = [
  { items: [{ to: '/', label: 'platform.nav.dashboard' }] },
  {
    heading: 'platform.nav.customers',
    items: [
      { to: '/clinics', label: 'platform.nav.clinics' },
      { to: '/sign-ups', label: 'platform.nav.signUps' },
      { to: '/payments', label: 'platform.nav.payments' },
      { to: '/plans', label: 'platform.nav.plans' },
    ],
  },
  {
    heading: 'platform.nav.system',
    items: [
      { to: '/backups', label: 'platform.nav.backups' },
      { to: '/storage', label: 'platform.nav.storage' },
      { to: '/email', label: 'platform.nav.email' },
      { to: '/users', label: 'platform.nav.users' },
      { to: '/activity', label: 'platform.nav.activity' },
      { to: '/settings', label: 'platform.nav.settings' },
    ],
  },
];

/**
 * The admin portal's shell: the navigation down the side (a drawer on a narrow screen), the page
 * beside it, and who is signed in at the foot. Amounts are written in the platform's currency.
 */
export default function PlatformLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [navOpenOn, setNavOpenOn] = useState<string | null>(null);
  const navOpen = navOpenOn === pathname;
  usePlatformFormat();

  return (
    <div className="relative flex h-dvh overflow-hidden bg-paper text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg"
      >
        {t('app.skipToContent')}
      </a>

      {/* The brand's navy, flat: the portal is Medzivo's own place, never mistaken for a clinic's. */}
      <aside className="hidden w-[15rem] shrink-0 flex-col bg-brand-navy text-white lg:flex">
        <div className="flex h-14 shrink-0 items-center px-4.5">
          <PortalBrand />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4">
          <PlatformNav tone="dark" />
        </div>
        <div className="shrink-0 border-t border-white/12 p-2">
          <AccountLinks tone="dark" />
        </div>
      </aside>

      {navOpen ? (
        <Drawer
          title={t('platform.nav.label')}
          side="start"
          size="xs"
          onClose={() => setNavOpenOn(null)}
          footer={
            <div className="-mx-3 -my-1 min-w-0 flex-1">
              <AccountLinks />
            </div>
          }
        >
          <div className="-mx-3">
            <PlatformNav onNavigate={() => setNavOpenOn(null)} />
          </div>
        </Drawer>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center gap-1.5 bg-brand-navy ps-1.5 pe-4 text-white lg:hidden">
          <button
            type="button"
            onClick={() => setNavOpenOn(pathname)}
            aria-label={t('platform.nav.open')}
            className="grid size-10 place-items-center rounded-md text-white hover:bg-white/10 focus-visible:outline-white"
          >
            <Icon name="menu" size={20} />
          </button>
          <PortalBrand />
        </header>
        {/* The padding is the scroller's own: FormActions' bar stands on its lower edge. */}
        <main
          id="main"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-5 outline-none has-[[data-action-bar]]:scroll-pb-28 sm:px-6 sm:has-[[data-action-bar]]:scroll-pb-20 lg:px-8 lg:py-6"
        >
          <Suspense fallback={<PageSpinner />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}

/**
 * The platform's currency for every amount the portal shows (Settings → Currency), and the clock of the
 * computer in front of the reader: a clinic has a time zone of its own, the portal has none.
 */
function usePlatformFormat() {
  const { data } = useQuery({
    queryKey: platformKeys.settings(),
    queryFn: ({ signal }) => platformApi.settings(signal),
    staleTime: 5 * 60_000,
  });
  const currency = data?.currency;
  useEffect(() => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    applyFormatSettings(
      formatSettingsFromRegional({
        ...DEFAULT_REGIONAL,
        timeZone,
        ...(currency ? { currency } : {}),
      }),
    );
  }, [currency]);
}

/** Medzivo's logo and "Admin", in words: this is the portal, not a clinic. The sign-in page heads itself with it too. */
export function PortalBrand({ onDark = true }: { onDark?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-2.5">
      <MedzivoLogo size={onDark ? 22 : 30} onDark={onDark} />
      <span
        className={`border-s ps-2.5 ${
          onDark
            ? 'border-white/25 text-sm text-brand-slate'
            : 'border-rule-strong text-base text-graphite-600'
        }`}
      >
        {t('platform.brandShort')}
      </span>
    </span>
  );
}

type Tone = 'dark' | 'light';

/** One line of the menu: words on a flat row, the page you are on a shade lighter. */
function rowClass(tone: Tone, current: boolean): string {
  const base =
    'flex w-full items-center rounded-md px-2.5 py-[7px] text-start text-sm transition-colors duration-100 pointer-coarse:py-2.5';
  if (tone === 'dark') {
    return `${base} focus-visible:outline-white ${
      current
        ? 'bg-white/12 font-medium text-white'
        : 'text-brand-slate hover:bg-white/6 hover:text-white'
    }`;
  }
  return `${base} ${
    current
      ? 'bg-pen-100 font-medium text-pen-800'
      : 'text-graphite-800 hover:bg-graphite-100 hover:text-ink'
  }`;
}

function PlatformNav({ onNavigate, tone = 'light' }: { onNavigate?: () => void; tone?: Tone }) {
  const { t } = useTranslation();
  const baseId = useId();
  return (
    <nav aria-label={t('platform.nav.label')} className="space-y-5">
      {NAV.map(({ heading, items }) => {
        const headingId = heading ? `${baseId}-${heading}` : undefined;
        return (
          <div key={heading ?? 'first'}>
            {heading ? (
              <p
                id={headingId}
                className={`px-2.5 pb-1 text-xs ${tone === 'dark' ? 'text-brand-slate/75' : 'text-graphite-500'}`}
              >
                {t(heading)}
              </p>
            ) : null}
            <ul aria-labelledby={headingId} className="space-y-px">
              {items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) => rowClass(tone, isActive)}
                  >
                    <span className="truncate">{t(item.label)}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Who is signed in, which opens their account, and the way out. */
function AccountLinks({ tone = 'light' }: { tone?: Tone }) {
  const { t } = useTranslation();
  const { user, logout } = usePlatformAuth();
  const [signingOut, setSigningOut] = useState(false);
  if (!user) return null;
  const dark = tone === 'dark';
  return (
    <>
      <NavLink to="/account" className={({ isActive }) => rowClass(tone, isActive)}>
        <span className="min-w-0">
          <span className={`block truncate font-medium ${dark ? 'text-white' : 'text-ink'}`}>
            {user.fullName}
          </span>
          <span
            className={`block truncate text-xs ${dark ? 'text-brand-slate/75' : 'text-graphite-500'}`}
          >
            {user.email}
          </span>
        </span>
      </NavLink>
      <button
        type="button"
        disabled={signingOut}
        aria-busy={signingOut || undefined}
        onClick={() => {
          setSigningOut(true);
          void logout().finally(() => setSigningOut(false));
        }}
        className={`mt-px disabled:opacity-50 ${rowClass(tone, false)}`}
      >
        {t('platform.nav.signOut')}
      </button>
    </>
  );
}
