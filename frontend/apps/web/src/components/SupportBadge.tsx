import { useTranslation } from 'react-i18next';
import { MedzivoMark } from '@/components/brand/MedzivoLogo';

/**
 * "Medzivo Support", on the navy of Medzivo's mark (docs/27): the clinic's support account is Medzivo's,
 * not one of the clinic's own people, wherever it is listed. A brand surface, not a status tone.
 */
export function SupportBadge({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-brand-navy py-0.5 ps-1.5 pe-2.5 text-xs font-semibold whitespace-nowrap text-white ${className}`}
    >
      <MedzivoMark size={12} />
      {t('support.badge')}
    </span>
  );
}
