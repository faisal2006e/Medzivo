import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

/**
 * A list that did not load says so, and offers to try again: it must never read as "none". Red comes
 * from here, so it is one red wherever it is said.
 */
export function NotRead({
  query,
  className = '',
  children,
}: {
  query: Pick<UseQueryResult, 'isFetching' | 'refetch'>;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <p role="alert" className={`text-sm font-medium text-strike-700 ${className}`}>
      {children}{' '}
      <button
        type="button"
        className="cursor-pointer underline underline-offset-2 hover:text-strike-900 disabled:cursor-default disabled:opacity-60 pointer-coarse:py-2"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {t('common.retry')}
      </button>
    </p>
  );
}
