import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/client';
import { Button } from './Button';

export interface ErrorStateProps {
  /** The caught error; its message is shown, and its trace id when the server sent one. */
  error?: unknown;
  title?: string;
  /** Shown as "Try again" when given. */
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

/**
 * What a screen shows when loading failed. Says what happened, offers the one
 * useful action (try again), and carries the server's trace id so a support
 * call can find the log line. What does not exist says only that: neither helps.
 */
export function ErrorState({ error, title, onRetry, retrying, className = '' }: ErrorStateProps) {
  const { t } = useTranslation();
  const apiError = error === undefined ? null : toApiError(error);
  const gone = apiError?.statusCode === 404;

  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className}`}
    >
      <h2 className="text-base font-medium text-ink">
        {gone ? t('errors.gone') : (title ?? t('errors.loadFailed'))}
      </h2>
      {apiError ? (
        <p className="mt-1 max-w-md text-sm text-graphite-500">{apiError.message}</p>
      ) : null}
      {apiError?.traceId && !gone ? (
        <p className="mt-1 text-xs text-graphite-500">
          {t('errors.traceId', { traceId: apiError.traceId })}
        </p>
      ) : null}
      {onRetry && !gone ? (
        <div className="mt-4">
          <Button onClick={onRetry} busy={retrying}>
            {t('common.retry')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
