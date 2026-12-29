import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MedzivoMark } from '@/components/brand/MedzivoLogo';
import { Icon } from '@/components/ui/Icon';
import { useAuth } from '@/hooks/useAuth';
import { useFormat } from '@/utils/format';

/** The longest a browser timer waits; a visit is an hour, but a clock can be wrong by more. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * A strip across the top of the clinic while Medzivo Support is signed in (docs/27): who from Medzivo,
 * why, and when the visit ends — so nobody at the screen mistakes support for the clinic's own admin.
 * At the end of the visit it signs out by itself; the server has already stopped answering by then.
 */
export function SupportBanner() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const format = useFormat();
  const support = user?.support ?? null;
  const [signingOut, setSigningOut] = useState(false);

  const endsAt = support?.endsAt;
  useEffect(() => {
    if (!endsAt) return;
    const wait = Math.min(Math.max(0, Date.parse(endsAt) - Date.now()), MAX_TIMER_MS);
    const timer = window.setTimeout(() => void logout(), wait);
    return () => window.clearTimeout(timer);
  }, [endsAt, logout]);

  if (!support) return null;

  const signOut = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <section
      aria-label={t('support.banner.title')}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 bg-brand-navy px-4 py-2 text-sm leading-snug text-white"
    >
      <span className="flex items-center gap-2 font-semibold">
        <MedzivoMark size={16} />
        {t('support.banner.title')}
      </span>
      <span className="text-brand-slate">
        {t('support.banner.who', { name: support.staffName, email: support.staffEmail })}
      </span>
      <span
        className="min-w-0 basis-full truncate text-brand-slate sm:basis-auto"
        title={support.reason}
      >
        {t('support.banner.reason', { reason: support.reason })}
      </span>
      <span className="ms-auto flex items-center gap-3">
        <span className="flex items-center gap-1.5 tabular-nums">
          <Icon name="clock" size={13} />
          {t('support.banner.ends', { time: format.time(support.endsAt) })}
        </span>
        <button
          type="button"
          onClick={() => void signOut()}
          disabled={signingOut}
          className="rounded-md px-2.5 py-1 font-medium ring-1 ring-white/40 ring-inset hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
        >
          {t('support.banner.signOut')}
        </button>
      </span>
    </section>
  );
}
