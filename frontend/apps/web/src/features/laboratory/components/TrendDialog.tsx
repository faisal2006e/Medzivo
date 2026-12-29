import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { TrendChart } from '@/features/clinical/TrendChart';
import type { LabItemDto, LabTrendPointDto } from '@/types/api';
import { useFormat } from '@/utils/format';
import { Flag, rangeText } from './ResultsTable';

/** One test over time: verified results only, against the range it was reported with. */
export function TrendDialog({
  patientId,
  item,
  onClose,
}: {
  patientId: number;
  item: LabItemDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery({
    queryKey: queryKeys.labOrders.trend(patientId, item.labTestId),
    queryFn: ({ signal }) =>
      apiGet<LabTrendPointDto[]>(
        API.LAB_ORDERS.TREND,
        { patientId, testId: item.labTestId },
        signal,
      ),
  });
  const points = query.data ?? [];
  const drawn = points.length > 1;
  const range = rangeText(item);
  return (
    <Dialog
      title={item.testName}
      description={[
        t('labOrders.trendHint'),
        range ? `${t('labOrders.columns.range')} ${range} ${item.unit ?? ''}`.trim() : null,
      ]
        .filter(Boolean)
        .join(' ')}
      onClose={onClose}
      wide={drawn}
    >
      {query.isPending ? (
        <Skeleton className="h-40" />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : points.length === 0 ? (
        <p className="text-base text-graphite-600">{t('labOrders.noTrend')}</p>
      ) : (
        <div className={drawn ? 'grid items-start gap-x-8 gap-y-5 sm:grid-cols-2' : ''}>
          {drawn ? (
            // Half the dialog is the size the chart is drawn for: any wider and its words grow with it.
            <TrendChart
              title={t('labOrders.columns.result')}
              unit={item.unit ?? ''}
              series={[
                {
                  label: item.testName,
                  tone: 'pen',
                  points: points.map((point) => ({ at: point.at, value: Number(point.value) })),
                },
              ]}
              {...(item.rangeLow === null ? {} : { low: Number(item.rangeLow) })}
              {...(item.rangeHigh === null ? {} : { high: Number(item.rangeHigh) })}
            />
          ) : null}
          <ul className="divide-y divide-rule-subtle text-sm">
            {points
              .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))
              .map((point) => (
                <li key={point.at} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="text-graphite-600">{format.dateTime(point.at)}</span>
                  <span className="text-end">
                    {point.flag ? (
                      <span className="me-2.5">
                        <Flag flag={point.flag} />
                      </span>
                    ) : null}
                    <span
                      className={`tabular-nums ${point.flag ? 'font-semibold text-strike-700' : 'font-medium text-ink'}`}
                    >
                      {Number(point.value)}
                    </span>{' '}
                    <span className="text-graphite-600">{point.unit ?? ''}</span>
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
