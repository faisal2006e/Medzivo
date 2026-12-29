import { useTranslation } from 'react-i18next';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { Button } from '@/components/ui/Button';
import { StatusMessage } from '@/components/ui/StatusMessage';

/** A lazily loaded chunk that no longer exists — the app was redeployed under this tab. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|Failed to fetch dynamically|error loading dynamically/i.test(
    message,
  );
}

/**
 * The route tree's error boundary: a render error or a failed chunk load shows
 * a way out instead of a white screen. A stale chunk after a deployment is by
 * far the common case, and a reload is its fix.
 */
export function RouteErrorPage() {
  return <CrashPage error={useRouteError()} />;
}

/** The whole window, for an error nothing below caught — the route tree's, or an app's that failed to load. */
export function CrashPage({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const stale = isChunkLoadError(error);
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : // Whatever was thrown, there is something to pass on to an administrator.
        typeof error === 'string' && error
        ? error
        : null;

  if (error && !stale) console.error(error);

  return (
    <main className="min-h-screen bg-paper px-6 pt-[18vh] pb-10">
      <StatusMessage
        alert
        className="mx-auto"
        title={stale ? t('errors.staleTitle') : t('errors.crashTitle')}
        detail={!stale && detail ? detail : null}
        actions={
          <Button variant="primary" onClick={() => window.location.reload()}>
            {t('errors.reload')}
          </Button>
        }
      >
        {stale ? t('errors.staleBody') : t('errors.crashBody')}
      </StatusMessage>
    </main>
  );
}
