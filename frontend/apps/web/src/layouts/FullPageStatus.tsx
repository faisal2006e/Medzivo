import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/Skeleton';
import { Spinner } from '@/components/ui/Spinner';

/** What the whole window shows while the session starts or a shell's code arrives. */
export function FullPageSpinner() {
  const { t } = useTranslation();
  return (
    <div className="grid min-h-screen place-items-center bg-paper text-sm text-graphite-500">
      {/* <output> is a polite live region: "Loading…" is announced once. */}
      <output className="flex items-center gap-2">
        <Spinner />
        {t('app.loading')}
      </output>
    </div>
  );
}

/**
 * The shape of a page while that page's code arrives: a title, its line, and what is under them.
 * It waits a moment before it shows, so a page that is quick does not flicker.
 */
export function PageSpinner() {
  const { t } = useTranslation();
  return (
    <output className="animate-late block">
      <span className="sr-only">{t('app.loading')}</span>
      <Skeleton className="h-6 w-44" />
      <Skeleton className="mt-2.5 h-3.5 w-64 max-w-full" />
      <Skeleton className="mt-7 h-72 w-full" />
    </output>
  );
}
