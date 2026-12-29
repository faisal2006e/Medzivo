import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { errorMessage } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot, UsualState } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { routePath } from '@/routes/access';
import { useFormat } from '@/utils/format';
import { builderApi } from '../api';
import type { CustomReportDto } from '../types';

/**
 * `/reports/builder`: the reports this clinic built for itself (docs/32 §3).
 *
 * They are not a separate kind of report: each one appears in the catalogue beside those that came
 * with the product, runs through the same screen and exports the same way. This page is only where
 * they are made and unmade.
 */
export default function ReportBuilderPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<CustomReportDto | null>(null);

  const reports = useQuery({
    queryKey: queryKeys.reportBuilder.list(),
    queryFn: ({ signal }) => builderApi.list(signal),
  });

  const remove = useMutation({
    mutationFn: (id: number) => builderApi.remove(id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.reportBuilder.all });
      await queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
      toast.success(t('reports.builder.deleted'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const list = reports.data ?? [];
  const add = (
    <Button variant="primary" size="sm" icon="plus" onClick={() => navigate('/reports/builder/new')}>
      {t('reports.builder.newTitle')}
    </Button>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        parent={{ to: routePath('reports'), label: t('nav.reports') }}
        title={t('reports.builder.title')}
        subtitle={
          list.length > 0
            ? t('reports.builder.listSubtitle', { count: list.length })
            : reports.isLoading
              ? '\u00a0'
              : undefined
        }
        actions={list.length > 0 ? add : null}
      />

      {reports.isError ? (
        <ErrorState
          error={reports.error}
          onRetry={() => void reports.refetch()}
          retrying={reports.isFetching}
        />
      ) : reports.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : list.length === 0 ? (
        <EmptyState
          title={t('reports.builder.noneTitle')}
          body={t('reports.builder.noneBody')}
          action={add}
          className="border-t border-rule"
        />
      ) : (
        <Card className="overflow-hidden">
          <Table label={t('reports.builder.caption')}>
            <thead>
              <tr>
                <Th>{t('reports.builder.name')}</Th>
                <Th className="hidden md:table-cell">{t('reports.builder.reads')}</Th>
                <Th className="hidden sm:table-cell">{t('common.status')}</Th>
                <Th className="hidden md:table-cell">{t('reports.builder.created')}</Th>
                <Th>
                  <span className="sr-only">{t('reports.builder.actionsColumn')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {list.map((report) => (
                <ReportLine key={report.id} report={report} onDelete={() => setDeleting(report)} />
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {deleting !== null && (
        <ConfirmDialog
          destructive
          title={t('reports.builder.deleteTitle', { name: deleting.name })}
          description={t('reports.builder.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function ReportLine({ report, onDelete }: { report: CustomReportDto; onDelete: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const status = report.isActive ? t('reports.builder.inUseShort') : t('reports.builder.outOfUse');
  return (
    <tr className="last:[&_td]:border-b-0">
      <Td>
        <Link
          to={`/reports/builder/${report.id}`}
          className="font-medium text-ink hover:text-pen-700 hover:underline"
        >
          {report.name}
        </Link>
        {report.description ? (
          <span className="block max-w-prose text-graphite-600">{report.description}</span>
        ) : null}
        {report.isActive ? null : (
          <span className="block text-graphite-500 sm:hidden">{status}</span>
        )}
      </Td>
      <Td className="hidden whitespace-nowrap md:table-cell">{report.sourceName}</Td>
      <Td className="hidden sm:table-cell">
        {report.isActive ? <UsualState>{status}</UsualState> : <StatusDot>{status}</StatusDot>}
      </Td>
      <Td className="hidden whitespace-nowrap tabular-nums md:table-cell">
        {format.date(report.createdAt)}
      </Td>
      <Td end>
        <div className="-my-1.5 flex items-center justify-end gap-1">
          {report.isActive ? (
            <Button
              variant="quiet"
              size="sm"
              onClick={() => navigate(`/reports/${report.reportId}`)}
            >
              {t('reports.run')}
            </Button>
          ) : null}
          <ActionMenu
            label={t('reports.builder.actions', { name: report.name })}
            items={[
              {
                key: 'edit',
                label: t('common.edit'),
                onSelect: () => navigate(`/reports/builder/${report.id}`),
              },
              {
                key: 'delete',
                label: t('common.delete'),
                danger: true,
                separated: true,
                onSelect: onDelete,
              },
            ]}
          />
        </div>
      </Td>
    </tr>
  );
}
