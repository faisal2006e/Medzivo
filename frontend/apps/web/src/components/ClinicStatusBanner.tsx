import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useHost, type HostClinicDto } from '@/app/host';
import { Icon, type IconName } from '@/components/ui/Icon';
import { useFormat } from '@/utils/format';

/** Whole days from one calendar date to another (`yyyy-MM-dd`), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

type BannerTone = 'pen' | 'flag' | 'strike';

const TONES: Record<BannerTone, { box: string; icon: IconName }> = {
  pen: { box: 'border-rule bg-frame text-graphite-700', icon: 'info' },
  flag: { box: 'border-flag-200 bg-flag-50 text-flag-900', icon: 'clock' },
  strike: { box: 'border-strike-200 bg-strike-50 text-strike-900', icon: 'lock' },
};

/** What the clinic's plan means for the people working in it today, or null when there is nothing to say. */
export function bannerFor(
  clinic: HostClinicDto | null,
  today: string,
): {
  tone: BannerTone;
  kind: 'trial' | 'trialLastDay' | 'pastDue' | 'readOnly';
  days?: number;
} | null {
  if (!clinic) return null;
  switch (clinic.status) {
    case 'trial': {
      if (!clinic.trialEndsAt) return null;
      const days = daysBetween(today, clinic.trialEndsAt);
      if (days <= 0) return { tone: 'flag', kind: 'trialLastDay' };
      return { tone: days <= 3 ? 'flag' : 'pen', kind: 'trial', days };
    }
    case 'pastDue':
      return { tone: 'flag', kind: 'pastDue' };
    case 'readOnly':
      return { tone: 'strike', kind: 'readOnly' };
    default:
      return null;
  }
}

/**
 * A strip across the top of the clinic's app while its plan needs attention (docs/20 §7): the days
 * left of a trial, a missed payment and when the clinic turns read-only, or that it is read-only —
 * so a refused sale or save never comes as a surprise. Nothing with one clinic per installation.
 * `subscriptionPath` is given to those who may open the Subscription page; others are told who to ask.
 */
export function ClinicStatusBanner({ subscriptionPath }: { subscriptionPath?: string }) {
  const { t } = useTranslation();
  const { clinic } = useHost();
  const format = useFormat();
  const banner = bannerFor(clinic, format.today());
  // A trial with days to spare is no alarm: it is a line in the sidebar (TrialNote).
  if (!banner || !clinic || banner.tone === 'pen') return null;

  const tone = TONES[banner.tone];
  const text =
    banner.kind === 'trial'
      ? t('clinicBanner.trial', { count: banner.days })
      : banner.kind === 'trialLastDay'
        ? t('clinicBanner.trialLastDay')
        : banner.kind === 'pastDue'
          ? t('clinicBanner.pastDue', {
              date: clinic.readOnlyFrom ? format.date(clinic.readOnlyFrom) : '',
            })
          : t('clinicBanner.readOnly');

  return (
    <div
      role={banner.kind === 'readOnly' ? 'alert' : 'status'}
      className={`flex shrink-0 items-start gap-2 border-b px-4 py-2 text-sm ${tone.box}`}
    >
      <Icon name={tone.icon} size={16} className="mt-0.5" />
      <span className="min-w-0">
        {text}{' '}
        {subscriptionPath ? (
          <Link to={subscriptionPath} className="font-medium underline underline-offset-2">
            {t('clinicBanner.open')}
          </Link>
        ) : banner.kind === 'trial' ? null : (
          t('clinicBanner.ask')
        )}
      </span>
    </div>
  );
}

/** The days left of a trial that has days to spare: one quiet line at the foot of the sidebar. */
export function TrialNote({ subscriptionPath }: { subscriptionPath?: string }) {
  const { t } = useTranslation();
  const { clinic } = useHost();
  const format = useFormat();
  const banner = bannerFor(clinic, format.today());
  if (banner?.tone !== 'pen') return null;
  const text = t('clinicBanner.trial', { count: banner.days });
  const box = 'block rounded-md px-2 py-1.5 text-xs text-graphite-600';
  return subscriptionPath ? (
    <Link to={subscriptionPath} className={`${box} hover:bg-graphite-200/60 hover:text-ink`}>
      {text}
    </Link>
  ) : (
    <p className={box}>{text}</p>
  );
}
