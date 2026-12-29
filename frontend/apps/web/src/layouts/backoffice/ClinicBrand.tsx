import { useTranslation } from 'react-i18next';
import { MedzivoMark } from '@/components/brand/MedzivoLogo';

/**
 * Whose clinic this is: Medzivo's mark and the clinic's own name. The same lines head
 * the sidebar, the phone's bar and the sign-in page.
 */
export function ClinicBrand({ name, size = 'sm' }: { name: string; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <MedzivoMark size={size === 'md' ? 28 : 22} />
      <span className="sr-only">{t('app.name')}</span>
      <span
        className={`line-clamp-2 min-w-0 leading-snug font-semibold text-ink ${size === 'md' ? 'text-md' : 'text-base'}`}
        title={name}
      >
        {name}
      </span>
    </span>
  );
}
