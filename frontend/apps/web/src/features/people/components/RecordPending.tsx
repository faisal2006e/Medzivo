import type { UseQueryResult } from '@tanstack/react-query';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader, type PageHeaderProps } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';

/**
 * A record's page while its record is on the way, or when it did not arrive: the way back and the
 * title stand where they will stand, so nothing jumps and a failed page is not a dead end.
 */
export function RecordPending({
  parent,
  title,
  query,
  rows,
}: {
  parent: PageHeaderProps['parent'];
  title: string;
  query: Pick<UseQueryResult, 'isError' | 'error' | 'refetch' | 'isFetching'>;
  rows?: number;
}) {
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader parent={parent} title={title} />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <FormSkeleton rows={rows} />
      )}
    </div>
  );
}
