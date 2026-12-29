import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { apiDelete, apiGet, apiPost, apiPut, errorMessage, toApiError } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { writeTime } from '@/components/ui/TimeField';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { routePath } from '@/routes/access';
import { ErrorCode } from '@/types/envelope';
import { useFormat, type Formatter } from '@/utils/format';
import { HistoryDialog } from '../components/HistoryDialog';
import { ScheduleDialog } from '../components/ScheduleDialog';
import type {
  ReportDeliveryDto,
  ReportScheduleDto,
  RunReportScheduleRequest,
  SaveReportScheduleRequest,
} from '../types';

/**
 * `/reports/schedules`: the reports that send themselves (docs/32 §6).
 *
 * Each one says when it next goes and when it last did, because "did the accountant get it?" is the
 * only question anybody asks of a scheduler; the last run opens its history.
 */
export default function ReportSchedulesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  // Six columns need a wide screen; on anything less a row says the same things under its name.
  const wide = useMediaQuery('(min-width: 1280px)');
  const [editing, setEditing] = useState<ReportScheduleDto | 'new' | null>(null);
  const [conflict, setConflict] = useState(false);
  const [deleting, setDeleting] = useState<ReportScheduleDto | null>(null);
  const [showing, setShowing] = useState<ReportScheduleDto | null>(null);
  const [sendingNow, setSendingNow] = useState<ReportScheduleDto | null>(null);
  const [testing, setTesting] = useState<ReportScheduleDto | null>(null);

  const schedules = useQuery({
    queryKey: queryKeys.reportSchedules.list(),
    queryFn: ({ signal }) => apiGet<ReportScheduleDto[]>(API.REPORT_SCHEDULES.LIST, undefined, signal),
  });

  const done = async (message: string) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.reportSchedules.all });
    toast.success(message);
  };

  const edit = (schedule: ReportScheduleDto | 'new' | null) => {
    setConflict(false);
    setEditing(schedule);
  };

  const save = useMutation({
    mutationFn: ({ id, body }: { id: number | null; body: SaveReportScheduleRequest }) =>
      id === null
        ? apiPost<ReportScheduleDto>(API.REPORT_SCHEDULES.LIST, body)
        : apiPut<ReportScheduleDto>(API.REPORT_SCHEDULES.ONE(id), body),
    onMutate: () => setConflict(false),
    onSuccess: async () => {
      edit(null);
      await done(t('reports.schedules.saved'));
    },
    onError: (error) => {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else toast.error(errorMessage(error));
    },
  });

  /** Somebody else's version into the open dialog, in place of what was typed. */
  const loadLatest = async (id: number) => {
    const latest = await schedules.refetch();
    if (latest.isError) {
      toast.error(errorMessage(latest.error));
      return;
    }
    // Closed first: the keyboard goes back to the row, so the dialog that opens knows where it came from.
    flushSync(() => edit(null));
    edit(latest.data?.find((one) => one.id === id) ?? null);
  };

  /** Paused and resumed from the row at once: the row says which it is, and the same menu undoes it. */
  const pause = useMutation({
    mutationFn: (schedule: ReportScheduleDto) =>
      apiPut<ReportScheduleDto>(API.REPORT_SCHEDULES.ONE(schedule.id), {
        ...asRequest(schedule),
        isActive: !schedule.isActive,
      }),
    onSuccess: (_, { name, isActive }) =>
      done(t(isActive ? 'reports.schedules.nowPaused' : 'reports.schedules.nowResumed', { name })),
    onError: async (error) => {
      const changed = toApiError(error).code === ErrorCode.ConcurrencyConflict;
      if (changed) await schedules.refetch();
      toast.error(changed ? t('reports.schedules.changedMeanwhile') : errorMessage(error));
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => apiDelete<void>(API.REPORT_SCHEDULES.ONE(id)),
    onSuccess: async () => {
      setDeleting(null);
      await done(t('reports.schedules.deleted'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  /**
   * Sending one now. What came of it is said in full: a run that reached the mail server and a run
   * that was refused both come back 200, because the schedule *ran*. What matters is the line it
   * wrote, so the toast says which it was rather than always "sent".
   */
  const run = useMutation({
    mutationFn: ({ id, body }: { id: number; body: RunReportScheduleRequest }) =>
      apiPost<ReportDeliveryDto>(API.REPORT_SCHEDULES.RUN(id), body),
    onSuccess: async (delivery) => {
      setSendingNow(null);
      setTesting(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.reportSchedules.all });
      if (delivery.result === 'sent' || delivery.result === 'empty') {
        toast.success(
          delivery.result === 'empty'
            ? t('reports.schedules.ranEmpty', { count: delivery.recipients.length })
            : t('reports.schedules.ranSent', { count: delivery.recipients.length, rows: delivery.rows }),
        );
      } else {
        toast.error(delivery.detail ?? t('reports.schedules.ranFailed'));
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const list = schedules.data ?? [];
  const add = (
    <Button variant="primary" size="sm" icon="plus" onClick={() => edit('new')}>
      {t('reports.schedules.add')}
    </Button>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        parent={{ to: routePath('reports'), label: t('nav.reports') }}
        title={t('reports.schedules.title')}
        actions={list.length > 0 ? add : null}
      />

      {schedules.isError ? (
        <ErrorState
          error={schedules.error}
          onRetry={() => void schedules.refetch()}
          retrying={schedules.isFetching}
        />
      ) : schedules.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : list.length === 0 ? (
        <EmptyState
          title={t('reports.schedules.noneTitle')}
          body={t('reports.schedules.noneBody')}
          action={add}
          className="border-t border-rule"
        />
      ) : (
        <Card className="overflow-hidden">
          <Table label={t('reports.schedules.caption')}>
            <thead>
              <tr>
                <Th>{t('reports.schedules.schedule')}</Th>
                {wide ? (
                  <>
                    <Th>{t('reports.schedules.when')}</Th>
                    <Th>{t('reports.schedules.to')}</Th>
                    <Th>{t('reports.schedules.next')}</Th>
                    <Th>{t('reports.schedules.last')}</Th>
                    <Th>
                      <span className="sr-only">{t('reports.builder.actionsColumn')}</span>
                    </Th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.map((schedule) => (
                <ScheduleLine
                  key={schedule.id}
                  schedule={schedule}
                  wide={wide}
                  onEdit={() => edit(schedule)}
                  onSend={() => setSendingNow(schedule)}
                  onTest={() => setTesting(schedule)}
                  onHistory={() => setShowing(schedule)}
                  onPause={() => pause.mutate(schedule)}
                  onDelete={() => setDeleting(schedule)}
                />
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {editing !== null && (
        <ScheduleDialog
          // Another version read is another form: it starts from what the server now has.
          key={editing === 'new' ? 'new' : `${editing.id}:${editing.rowVersion}`}
          schedule={editing === 'new' ? null : editing}
          busy={save.isPending}
          conflict={conflict}
          onLoadLatest={() => void (editing === 'new' ? null : loadLatest(editing.id))}
          onSave={(body) => save.mutate({ id: editing === 'new' ? null : editing.id, body })}
          onClose={() => edit(null)}
        />
      )}

      {showing !== null && <HistoryDialog schedule={showing} onClose={() => setShowing(null)} />}

      {sendingNow !== null && (
        <ConfirmDialog
          destructive={false}
          title={t('reports.schedules.runNowTitle', { name: sendingNow.name })}
          description={t('reports.schedules.runNowBody', {
            count: sendingNow.recipients.length + sendingNow.cc.length + sendingNow.bcc.length,
          })}
          confirmLabel={t('reports.schedules.runNow')}
          pending={run.isPending}
          onConfirm={() => run.mutate({ id: sendingNow.id, body: { test: false } })}
          onClose={() => setSendingNow(null)}
        />
      )}

      {testing !== null && (
        <TestDialog
          schedule={testing}
          busy={run.isPending}
          onSend={(to) => run.mutate({ id: testing.id, body: { test: true, to } })}
          onClose={() => setTesting(null)}
        />
      )}

      {deleting !== null && (
        <ConfirmDialog
          destructive
          title={t('reports.schedules.deleteTitle', { name: deleting.name })}
          description={t('reports.schedules.deleteBody')}
          confirmLabel={t('common.delete')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function ScheduleLine({
  schedule,
  wide,
  onEdit,
  onSend,
  onTest,
  onHistory,
  onPause,
  onDelete,
}: {
  schedule: ReportScheduleDto;
  wide: boolean;
  onEdit: () => void;
  onSend: () => void;
  onTest: () => void;
  onHistory: () => void;
  onPause: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const to = audience(schedule, t);

  const next = !schedule.ownerCanStillRunIt ? (
    <span className="text-flag-700">{t('reports.schedules.ownerGone')}</span>
  ) : schedule.isActive ? (
    format.dateTime(schedule.nextRunUtc)
  ) : (
    <span className="text-graphite-600">{t('reports.schedules.paused')}</span>
  );

  const last =
    schedule.lastRunUtc === null ? (
      <span className="text-graphite-600">{t('reports.schedules.never')}</span>
    ) : (
      <button
        type="button"
        onClick={onHistory}
        aria-label={t('reports.schedules.lastHistory', {
          when: format.dateTime(schedule.lastRunUtc),
          name: schedule.name,
        })}
        className="text-start text-pen-700 underline-offset-2 hover:text-pen-900 hover:underline"
      >
        {format.dateTime(schedule.lastRunUtc)}
      </button>
    );

  const name = (
    <div className="min-w-0">
      <button
        type="button"
        onClick={onEdit}
        className="text-start font-medium text-ink hover:text-pen-700 hover:underline"
      >
        {schedule.name}
      </button>
      {schedule.reportName === schedule.name ? null : (
        <span className="block text-graphite-600">{schedule.reportName}</span>
      )}
    </div>
  );

  // Pulled out of the row's padding, so the button's words sit on the same line as the name.
  const actions = (
    <div className="-my-1.5 flex shrink-0 items-center justify-end gap-1">
      <Button variant="quiet" size="sm" onClick={onSend}>
        {t('reports.schedules.runNow')}
      </Button>
      <ActionMenu
        label={t('reports.schedules.actions', { name: schedule.name })}
        items={[
          { key: 'edit', label: t('common.edit'), onSelect: onEdit },
          { key: 'test', label: t('reports.schedules.runTest'), onSelect: onTest },
          { key: 'history', label: t('reports.schedules.history'), onSelect: onHistory },
          schedule.isActive
            ? { key: 'pause', label: t('reports.schedules.pause'), onSelect: onPause }
            : { key: 'pause', label: t('reports.schedules.resume'), onSelect: onPause },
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
  );

  if (!wide) {
    return (
      <tr className="last:[&_td]:border-b-0">
        <Td>
          <div className="flex items-start justify-between gap-3">
            {name}
            {actions}
          </div>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            {(
              [
                ['when', when(schedule, t, format)],
                ['to', to],
                ['next', next],
                ['last', last],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="text-graphite-600">{t(`reports.schedules.${key}`)}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </Td>
      </tr>
    );
  }

  return (
    <tr className="last:[&_td]:border-b-0">
      <Td className="min-w-48">{name}</Td>
      <Td>{when(schedule, t, format)}</Td>
      <Td>
        <span className="block max-w-36 truncate 2xl:max-w-64" title={to}>
          {to}
        </span>
      </Td>
      <Td className="whitespace-nowrap tabular-nums">{next}</Td>
      <Td className="whitespace-nowrap tabular-nums">{last}</Td>
      <Td end>{actions}</Td>
    </tr>
  );
}

/** A schedule as it would be saved with nothing changed. */
function asRequest(schedule: ReportScheduleDto): SaveReportScheduleRequest {
  return {
    name: schedule.name,
    reportId: schedule.reportId,
    cadence: schedule.cadence,
    timeOfDay: schedule.timeOfDay,
    dayOfWeek: schedule.dayOfWeek,
    dayOfMonth: schedule.dayOfMonth,
    arguments: schedule.arguments,
    datePreset: schedule.datePreset,
    recipients: schedule.recipients,
    cc: schedule.cc,
    bcc: schedule.bcc,
    separateCopies: schedule.separateCopies,
    emailTemplateId: schedule.emailTemplateId,
    attachFile: schedule.attachFile,
    isActive: schedule.isActive,
    rowVersion: schedule.rowVersion,
  };
}

/** Who it goes to, with the copied-in counted rather than listed: a row is one line. */
function audience(schedule: ReportScheduleDto, t: TFunction): string {
  const names = schedule.recipients.join(', ');
  const copied = schedule.cc.length + schedule.bcc.length;
  return copied === 0 ? names : t('reports.schedules.andMore', { names, count: copied });
}

/** "Every day at 21:00", in words, on the clinic's own clock. */
function when(schedule: ReportScheduleDto, t: TFunction, format: Formatter): string {
  // Kept in one piece, so a narrow column never leaves "am" on a line of its own.
  const at = writeTime(schedule.timeOfDay, format.settings.timeFormat).replace(' ', '\u00a0');
  if (schedule.cadence === 'daily') return t('reports.schedules.everyDay', { at });
  if (schedule.cadence === 'weekly') {
    return t('reports.schedules.everyWeek', { day: t(`reports.schedules.days.${schedule.dayOfWeek}`), at });
  }

  // "the 1st", "the 22nd": the suffix belongs to the language, so it lives in the phrase itself.
  return t('reports.schedules.everyMonth', { count: schedule.dayOfMonth, at, ordinal: true });
}

/**
 * Sending one to yourself before you trust it with the accountant's inbox. One address, never the
 * schedule's own, and the message arrives marked as a test.
 */
function TestDialog({
  schedule,
  busy,
  onSend,
  onClose,
}: {
  schedule: ReportScheduleDto;
  busy: boolean;
  onSend: (to: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [to, setTo] = useState(user?.email ?? '');

  return (
    <Dialog
      title={t('reports.schedules.runTestTitle', { name: schedule.name })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            type="submit"
            form="report-test-form"
            variant="primary"
            busy={busy}
            disabled={to.trim() === ''}
          >
            {t('reports.schedules.sendTest')}
          </Button>
        </>
      }
    >
      <form
        id="report-test-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (to.trim() !== '') onSend(to.trim());
        }}
      >
        <Field
          label={t('reports.schedules.testTo')}
          hint={t('reports.schedules.testToHint')}
          required
        >
          <Input type="email" value={to} onChange={setTo} />
        </Field>
      </form>
    </Dialog>
  );
}
