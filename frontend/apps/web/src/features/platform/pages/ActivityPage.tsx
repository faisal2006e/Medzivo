import { useEffect } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useHost } from '@/app/host';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Skeleton } from '@/components/ui/Skeleton';
import { platformApi, platformKeys } from '../api';
import { ActivityTable, actionLabel } from '../components/ActivityTable';
import { Pager } from '../components/PlatformBits';
import { AUDIT_ACTIONS } from '../types';

const PAGE_SIZE = 50;

/** Everything done in the portal, and every status the hourly check changed, newest first. */
export default function ActivityPage() {
  const { t } = useTranslation();
  const { authenticator } = useHost();
  const [params, setParams] = useSearchParams();
  const action = params.get('action') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = { action, page, pageSize: PAGE_SIZE };
  // Nothing to look for where the server uses no authenticator — unless a link already does.
  const actions = AUDIT_ACTIONS.filter(
    (value) => authenticator || value === action || !value.includes('Authenticator'),
  );
  const activity = useQuery({
    queryKey: platformKeys.activity(query),
    queryFn: ({ signal }) => platformApi.activity(query, signal),
    placeholderData: keepPreviousData,
  });

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  // A page past the end (an old link) is not an empty log: back to the first.
  const beyond = page > 1 && !activity.isPlaceholderData && activity.data?.items.length === 0;
  useEffect(() => {
    if (beyond) update({ page: null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only being past the end moves the address
  }, [beyond]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.activity.title')}
        subtitle={
          activity.data ? t('platform.activity.count', { count: activity.data.total }) : undefined
        }
      />
      <div className="w-full sm:w-64">
        <SearchableSelect
          size="sm"
          className="w-full"
          triggerClassName="w-full"
          value={action}
          onChange={(value) => update({ action: value || null, page: null })}
          options={actions.map((value) => ({ value, label: actionLabel(t, value) }))}
          placeholder={t('platform.activity.allActions')}
          clearable
          aria-label={t('platform.activity.action')}
        />
      </div>
      <Card className="overflow-hidden">
        {activity.isError ? (
          <ErrorState
            error={activity.error}
            onRetry={() => void activity.refetch()}
            retrying={activity.isFetching}
          />
        ) : !activity.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            {[0, 1, 2, 3, 4, 5].map((key) => (
              <Skeleton key={key} className="h-8" />
            ))}
          </div>
        ) : activity.data.items.length === 0 ? (
          <EmptyState title={t(action ? 'platform.activity.noMatch' : 'platform.activity.empty')} />
        ) : (
          <>
            <ActivityTable entries={activity.data.items} />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              total={activity.data.total}
              onPage={(next) => update({ page: next > 1 ? String(next) : null })}
            />
          </>
        )}
      </Card>
    </div>
  );
}
