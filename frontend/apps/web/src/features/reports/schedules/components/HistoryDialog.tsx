import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useFormat } from '@/utils/format';
import type { DeliveryResult, ReportDeliveryDto, ReportScheduleDto } from '../types';

const RESULT_TONES: Record<DeliveryResult, Tone> = {
  sent: 'mark',
  empty: 'neutral',
  failed: 'strike',
  refused: 'flag',
};

/** What became of each run, newest first: when, whether it arrived, and why not. */
export function HistoryDialog({
  schedule,
  onClose,
}: {
  schedule: ReportScheduleDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const deliveries = useQuery({
    queryKey: queryKeys.reportSchedules.deliveries(schedule.id),
    queryFn: ({ signal }) =>
      apiGet<ReportDeliveryDto[]>(API.REPORT_SCHEDULES.DELIVERIES(schedule.id), undefined, signal),
  });

  return (
    <Dialog
      title={t('reports.schedules.historyOf', { name: schedule.name })}
      wide
      onClose={onClose}
    >
      {deliveries.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : deliveries.isError ? (
        <ErrorState error={deliveries.error} onRetry={() => void deliveries.refetch()} />
      ) : (deliveries.data?.length ?? 0) === 0 ? (
        <p className="text-graphite-600">{t('reports.schedules.notYet')}</p>
      ) : (
        <Card className="overflow-hidden">
          <Table label={t('reports.schedules.historyOf', { name: schedule.name })}>
            <thead>
              <tr>
                <Th>{t('reports.schedules.when')}</Th>
                <Th>{t('reports.schedules.result')}</Th>
                <Th end>{t('reports.schedules.rowsColumn')}</Th>
              </tr>
            </thead>
            <tbody>
              {deliveries.data?.map((delivery) => (
                <tr key={delivery.id} className="last:[&_td]:border-b-0">
                  <Td className="tabular-nums sm:whitespace-nowrap">
                    {format.dateTime(delivery.runAtUtc)}
                    {delivery.isTest ? (
                      <span className="block text-graphite-500">
                        {t('reports.schedules.wasTest')}
                      </span>
                    ) : null}
                  </Td>
                  <Td className="w-full wrap-anywhere">
                    <StatusDot tone={RESULT_TONES[delivery.result]}>
                      {t(`reports.schedules.results.${delivery.result}`)}
                    </StatusDot>
                    {delivery.detail === null ? null : (
                      <span className="mt-0.5 block text-graphite-600">{delivery.detail}</span>
                    )}
                  </Td>
                  <Td end>{format.number(delivery.rows)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </Dialog>
  );
}
