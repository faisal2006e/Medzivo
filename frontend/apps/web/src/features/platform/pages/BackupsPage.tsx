import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { browserNavigation } from '@/app/host';
import { FormCheckbox, FormInput, FormSelect, useServerErrors } from '@/components/form';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon } from '@/components/ui/Icon';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useFormat, type Formatter } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { BackupDestinationDialog } from '../components/BackupDestinationDialog';
import { useSaveFailure } from '../components/useSaveFailure';
import type {
  BackupDestinationDto,
  BackupItemDto,
  BackupOverviewDto,
  BackupRunDto,
  BackupRunStatus,
  BackupTestResultDto,
} from '../types';

/**
 * `/backups`, the estate's backups (docs/25 §6): first whether they are in order, then each run with a
 * download for every file it holds, then the destinations and connecting them. With no destination
 * chosen, backups go to the platform's own storage: the default connector under File storage.
 */
export default function BackupsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const backups = useQuery({
    queryKey: platformKeys.backups(),
    queryFn: ({ signal }) => platformApi.backups(signal),
    // While a run waits or runs, watch it.
    refetchInterval: (query) =>
      query.state.data?.runs.some((run) => active(run.status)) ? 3000 : false,
  });

  // Back from signing in to Google or Microsoft: said once, then taken out of the address.
  const answered = useRef<string | null>(null);
  const loaded = backups.data;
  useEffect(() => {
    const connected = params.get('connected');
    const failed = params.get('connectError');
    if (!connected && !failed) return;
    // The name comes from the list, so a success waits for it.
    if (!failed && !loaded) return;
    if (answered.current === params.toString()) return;
    answered.current = params.toString();

    if (failed) {
      // A code, worded here: the address is anyone's to write, so it never supplies the words.
      const known = (CONNECT_ERRORS as readonly string[]).includes(failed);
      toast.error(
        t(
          `platform.backups.destinations.connectErrors.${known ? (failed as ConnectError) : 'unknown'}`,
        ),
      );
    } else {
      const name = loaded?.destinations.find((d) => String(d.id) === connected)?.name ?? '';
      toast.success(t('platform.backups.destinations.connected', { name }));
    }

    setParams({}, { replace: true });
    void queryClient.invalidateQueries({ queryKey: platformKeys.backups() });
  }, [params, setParams, toast, t, queryClient, loaded]);

  return (
    <div className="space-y-5">
      {backups.data ? (
        <Loaded overview={backups.data} />
      ) : (
        <>
          <PageHeader title={t('platform.backups.title')} />
          {backups.isError ? (
            <ErrorState
              error={backups.error}
              onRetry={() => void backups.refetch()}
              retrying={backups.isFetching}
            />
          ) : (
            <div className="animate-late space-y-2" aria-hidden>
              <Skeleton className="mb-5 h-16 max-w-3xl" />
              {[0, 1, 2, 3].map((key) => (
                <Skeleton key={key} className="h-9" />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Loaded({ overview }: { overview: BackupOverviewDto }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [scheduling, setScheduling] = useState(false);

  const using = overview.destinations.find((d) => d.id === overview.settings.destinationId) ?? null;
  const busy = overview.runs.find((run) => active(run.status)) ?? null;
  // Somewhere to go: the destination the schedule names, or else the platform's own storage.
  const ready =
    overview.settings.destinationId === null
      ? overview.platformStorage !== null
      : using?.ready === true;

  const backUpNow = async () => {
    setAsking(true);
    try {
      await platformApi.backUpNow(null);
      toast.success(t('platform.backups.queued'));
      await queryClient.invalidateQueries({ queryKey: platformKeys.backups() });
    } catch (caught) {
      report(caught);
    } finally {
      setAsking(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('platform.backups.title')}
        actions={
          <>
            <Button size="sm" onClick={() => setScheduling(true)}>
              {t('platform.backups.schedule.change')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={asking}
              disabled={!ready || busy !== null}
              onClick={() => void backUpNow()}
            >
              {t('platform.backups.backUpNow')}
            </Button>
          </>
        }
      />

      <Standing overview={overview} busy={busy} />
      <RunsTable runs={overview.runs} />
      <DestinationsTable destinations={overview.destinations} />

      {scheduling ? (
        <ScheduleDialog overview={overview} onClose={() => setScheduling(false)} />
      ) : null}
    </>
  );
}

/* ── How backups stand ───────────────────────────────────────────────────── */

/** Whether the clinics are safe, in one sentence, over the last good backup, the next and where they go. */
function Standing({ overview, busy }: { overview: BackupOverviewDto; busy: BackupRunDto | null }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { settings, lastSucceeded, platformStorage } = overview;
  const latest = overview.runs.find((run) => !active(run.status));
  const destination = overview.destinations.find((d) => d.id === settings.destinationId);
  const warned = overview.problem !== null || overview.overdue;

  // What a notice says already is not said twice.
  const sentence: { tone: Tone; words: string; why?: string | null } | null = busy
    ? {
        tone: 'pen',
        words: t(
          busy.status === 'running' ? 'platform.backups.running' : 'platform.backups.waiting',
        ),
      }
    : warned
      ? null
      : latest?.status === 'failed'
        ? { tone: 'strike', words: t('platform.backups.lastFailed'), why: latest.error }
        : !settings.enabled
          ? { tone: 'flag', words: t('platform.backups.automaticOff') }
          : !lastSucceeded
            ? { tone: 'flag', words: t('platform.backups.noneYet') }
            : { tone: 'mark', words: t('platform.backups.upToDate') };

  // What cannot run is not promised.
  const planned = settings.enabled && overview.nextAt !== null && overview.problem === null;
  return (
    <div className="space-y-4">
      {overview.problem ? (
        <Notice
          tone="strike"
          live="alert"
          title={t('platform.backups.problemTitle')}
          actions={
            settings.destinationId === null ? (
              <Link to="/storage" className={buttonClass('secondary', 'sm')}>
                {t('platform.nav.storage')}
              </Link>
            ) : undefined
          }
        >
          {overview.problem}
        </Notice>
      ) : overview.overdue ? (
        <Notice tone="flag" live="status" title={t('platform.backups.overdueTitle')}>
          {t('platform.backups.overdueBody')}
        </Notice>
      ) : null}

      {/* <output> is a polite live region: a run starting and finishing is announced. */}
      <output className="block text-md empty:hidden">
        {sentence ? (
          <StatusDot tone={sentence.tone}>
            <span className="font-medium whitespace-normal text-ink">{sentence.words}</span>
          </StatusDot>
        ) : null}
        {sentence?.why ? (
          <span className="mt-0.5 block ps-3.75 text-sm text-graphite-600">{sentence.why}</span>
        ) : null}
      </output>

      <dl className="flex flex-wrap gap-x-12 gap-y-4">
        <Fact
          label={t('platform.backups.lastGood')}
          value={
            lastSucceeded?.finishedAt
              ? format.dateTime(lastSucceeded.finishedAt)
              : t('platform.backups.none')
          }
          detail={lastSucceeded ? bytes(lastSucceeded.totalBytes, format) : null}
        />
        <Fact
          label={t('platform.backups.next')}
          value={planned ? format.dateTime(overview.nextAt) : t('platform.backups.notPlanned')}
          detail={
            settings.enabled ? rhythm(t, format, overview) : t('platform.backups.automaticOff')
          }
        />
        <Fact
          label={t('platform.backups.keptIn')}
          value={
            destination?.name ?? platformStorage?.name ?? t('platform.backups.schedule.notSetUp')
          }
          detail={
            settings.keepLocalRuns > 0
              ? t('platform.backups.schedule.alsoLocal', { count: settings.keepLocalRuns })
              : null
          }
        />
      </dl>
    </div>
  );
}

function Fact({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-graphite-500">{label}</dt>
      <dd className="mt-0.5 text-base text-ink tabular-nums">
        {value}
        {detail ? <span className="block text-sm text-graphite-600">{detail}</span> : null}
      </dd>
    </div>
  );
}

function everyLabel(t: TFunction, hours: number): string {
  if (hours === 24) return t('platform.backups.schedule.everyDaily');
  if (hours === 1) return t('platform.backups.schedule.everyHour');
  return t('platform.backups.schedule.everyHours', { hours });
}

/** "Every 8 hours, at 02:00, 10:00, 18:00" on the portal's clock; a longer day goes without its times. */
function rhythm(t: TFunction, format: Formatter, overview: BackupOverviewDto): string {
  const every = everyLabel(t, overview.settings.everyHours);
  if (overview.timesUtc.length > 4) return every;
  const times = overview.timesUtc.map((utc) => portalTime(utc, format, overview.nextAt)).toSorted();
  return t('platform.backups.schedule.times', { every, times: times.join(', ') });
}

/* ── The schedule ────────────────────────────────────────────────────────── */

/** The schedule's choice of the platform's own storage: no destination. */
const PLATFORM_STORAGE = 'platform';

interface ScheduleValues {
  enabled: boolean;
  everyHours: string;
  firstAtUtc: string;
  keepLocalRuns: string;
  destinationId: string;
}

function ScheduleDialog({
  overview,
  onClose,
}: {
  overview: BackupOverviewDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const formId = useId();
  const saveFailure = useSaveFailure();
  const [failure, setFailure] = useState<string | null>(null);
  // As they were when the dialog opened: the page goes on refreshing behind it while a run is going.
  const [settings] = useState(overview.settings);

  const schema = useMemo(
    () =>
      z.object({
        enabled: z.boolean(),
        everyHours: z.string(),
        firstAtUtc: z
          .string()
          .trim()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/, t('platform.backups.schedule.firstAtInvalid')),
        keepLocalRuns: z
          .string()
          .trim()
          .refine(
            (value) => /^\d+$/.test(value) && Number(value) <= 30,
            t('platform.backups.schedule.keepLocalInvalid'),
          ),
        destinationId: z.string(),
      }),
    [t],
  );
  const form = useForm<ScheduleValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      enabled: settings.enabled,
      everyHours: String(settings.everyHours),
      firstAtUtc: settings.firstAtUtc,
      keepLocalRuns: String(settings.keepLocalRuns),
      destinationId: settings.destinationId ? String(settings.destinationId) : PLATFORM_STORAGE,
    },
  });
  const applyServerErrors = useServerErrors(form);
  const firstAt = useWatch({ control: form.control, name: 'firstAtUtc' });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await platformApi.saveBackupSettings({
        enabled: values.enabled,
        everyHours: Number(values.everyHours),
        firstAtUtc: values.firstAtUtc.trim(),
        keepLocalRuns: Number(values.keepLocalRuns),
        destinationId:
          values.destinationId === PLATFORM_STORAGE ? null : Number(values.destinationId),
        rowVersion: settings.rowVersion,
      });
      toast.success(t('platform.backups.schedule.saved'));
      await queryClient.invalidateQueries({ queryKey: platformKeys.backups() });
      onClose();
    } catch (caught) {
      if (applyServerErrors(caught)) return;
      setFailure(saveFailure(caught));
    }
  });

  const local = readerTime(firstAt);
  return (
    <Dialog
      title={t('platform.backups.schedule.title')}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={form.formState.isSubmitting}>
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2"
      >
        <FormCheckbox
          control={form.control}
          name="enabled"
          label={t('platform.backups.schedule.enabled')}
          hint={t('platform.backups.schedule.enabledHint')}
          wide
        />
        <FormSelect
          control={form.control}
          name="everyHours"
          label={t('platform.backups.schedule.every')}
          options={overview.everyHoursOptions.map((hours) => ({
            value: String(hours),
            label: everyLabel(t, hours),
          }))}
        />
        <FormInput
          control={form.control}
          name="firstAtUtc"
          label={t('platform.backups.schedule.firstAt')}
          inputMode="numeric"
          placeholder="01:00"
          className="max-w-28"
          hint={
            local
              ? t('platform.backups.schedule.firstAtHint', { local })
              : t('platform.backups.schedule.firstAtFormat')
          }
        />
        <FormSelect
          control={form.control}
          name="destinationId"
          label={t('platform.backups.schedule.destination')}
          wide
          hint={
            overview.platformStorage
              ? t('platform.backups.schedule.platformStorageHint', {
                  name: overview.platformStorage.name,
                  location: `${overview.platformStorage.bucket}/${overview.platformStorage.folder}`,
                })
              : t('platform.backups.schedule.platformStorageNone')
          }
          options={[
            {
              value: PLATFORM_STORAGE,
              label: t('platform.backups.schedule.platformStorage'),
              hint: overview.platformStorage?.name ?? t('platform.backups.schedule.notSetUp'),
            },
            ...overview.destinations.map((d) => ({
              value: String(d.id),
              label: d.name,
              hint: t(`platform.backups.destinations.providers.${d.provider}`),
            })),
          ]}
        />
        <FormInput
          control={form.control}
          name="keepLocalRuns"
          label={t('platform.backups.schedule.keepLocal')}
          inputMode="numeric"
          className="max-w-28"
          wide
          hint={
            overview.localFolder ? (
              <span className="break-words">
                {t('platform.backups.schedule.keepLocalIn', { folder: overview.localFolder })}
              </span>
            ) : (
              t('platform.backups.schedule.keepLocalHint')
            )
          }
        />
        {failure ? (
          <div className="sm:col-span-full">
            <Notice tone="strike" live="alert" title={failure} />
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

/* ── Destinations ────────────────────────────────────────────────────────── */

function DestinationsTable({ destinations }: { destinations: BackupDestinationDto[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<BackupDestinationDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BackupDestinationDto | null>(null);
  const [disconnecting, setDisconnecting] = useState<BackupDestinationDto | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, BackupTestResultDto>>({});
  // On a phone the row's button does not fit beside its name and status: it leads the menu instead.
  const phone = useMediaQuery('(max-width: 639px)');

  const refresh = () => queryClient.invalidateQueries({ queryKey: platformKeys.backups() });

  const test = async (destination: BackupDestinationDto) => {
    setPending(`test-${destination.id}`);
    try {
      const result = await platformApi.testBackupDestination(destination.id);
      setResults((current) => ({ ...current, [destination.id]: result }));
    } catch (caught) {
      report(caught);
    } finally {
      setPending(null);
    }
  };

  const connect = async (destination: BackupDestinationDto) => {
    setPending(`connect-${destination.id}`);
    try {
      const { authorizeUrl } = await platformApi.connectBackupDestination(destination.id);
      browserNavigation.assign(authorizeUrl);
    } catch (caught) {
      report(caught);
      setPending(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('platform.backups.destinations.title')}
        hint={destinations.length > 0 ? t('platform.backups.destinations.subtitle') : undefined}
        actions={
          <Button size="sm" onClick={() => setEditing('new')}>
            {t('platform.backups.destinations.add')}
          </Button>
        }
        divided
      />

      {destinations.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">
          {t('platform.backups.destinations.empty')}
        </p>
      ) : (
        <Table label={t('platform.backups.destinations.title')}>
          <thead>
            <tr>
              <Th>{t('platform.backups.form.name')}</Th>
              <Th>{t('common.status')}</Th>
              <Th className="max-md:hidden">{t('platform.backups.form.folder')}</Th>
              <Th className="max-lg:hidden">{t('platform.backups.destinations.keptFor')}</Th>
              <Th>
                <span className="sr-only">{t('platform.actionsColumn')}</span>
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {destinations.map((destination) => {
              const result = results[destination.id];
              const oauth = destination.provider !== 'storageConnector';
              const folder = oauth
                ? destination.folder
                : [destination.bucket, destination.folder].filter(Boolean).join('/');
              // The one thing to do next: sign in to the account, or see whether it still answers.
              const first =
                oauth && !destination.ready
                  ? {
                      label: t('platform.backups.destinations.connect'),
                      busy: pending === `connect-${destination.id}`,
                      disabled: false,
                      run: () => void connect(destination),
                    }
                  : {
                      label: t('platform.backups.destinations.test'),
                      busy: pending === `test-${destination.id}`,
                      disabled: !destination.ready,
                      run: () => void test(destination),
                    };
              // A phone's menu closes when Check is chosen: the row says that it is running.
              const checking = phone && pending === `test-${destination.id}`;
              const items: ActionMenuItem[] = [
                ...(phone
                  ? [
                      {
                        key: 'first',
                        label: first.label,
                        disabled: first.busy || first.disabled,
                        onSelect: first.run,
                      },
                    ]
                  : []),
                { key: 'edit', label: t('common.edit'), onSelect: () => setEditing(destination) },
                ...(oauth && destination.ready
                  ? [
                      {
                        key: 'reconnect',
                        label: t('platform.backups.destinations.reconnect'),
                        disabled: pending === `connect-${destination.id}`,
                        onSelect: () => void connect(destination),
                      },
                      {
                        key: 'disconnect',
                        label: t('platform.backups.destinations.disconnect'),
                        onSelect: () => setDisconnecting(destination),
                      },
                    ]
                  : []),
                ...(destination.inUse
                  ? []
                  : [
                      {
                        key: 'delete',
                        label: t('common.delete'),
                        danger: true,
                        separated: true,
                        onSelect: () => setDeleting(destination),
                      },
                    ]),
              ];
              return (
                <Fragment key={destination.id}>
                  <tr className={result || checking ? '[&>td]:border-b-0' : undefined}>
                    <Td className="py-3">
                      <span className="font-medium">{destination.name}</span>
                      <span className="mt-0.5 block text-graphite-600">
                        {t(`platform.backups.destinations.providers.${destination.provider}`)}
                      </span>
                      {destination.account ? (
                        <span className="block wrap-anywhere text-graphite-600">
                          {t('platform.backups.destinations.account', {
                            account: destination.account,
                          })}
                        </span>
                      ) : null}
                      <span className="mt-0.5 block font-mono text-xs wrap-anywhere text-graphite-600 md:hidden">
                        {folder}
                      </span>
                    </Td>
                    <Td className="py-3">
                      <StatusDot tone={destination.ready ? 'mark' : 'flag'}>
                        {destination.ready
                          ? t('platform.backups.destinations.ready')
                          : oauth
                            ? t('platform.backups.destinations.notConnected')
                            : t('platform.backups.destinations.connectorOff')}
                      </StatusDot>
                      {destination.inUse ? (
                        <span className="mt-0.5 block ps-3.75 text-xs text-graphite-500">
                          {t('platform.backups.destinations.inUse')}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="py-3 font-mono wrap-anywhere max-md:hidden">{folder}</Td>
                    <Td className="py-3 whitespace-nowrap max-lg:hidden">
                      {destination.deleteAfterDays > 0
                        ? t('platform.backups.destinations.keptDays', {
                            count: destination.deleteAfterDays,
                          })
                        : t('platform.backups.destinations.keptForever')}
                    </Td>
                    <Td className="w-px">
                      <div className="flex items-center justify-end gap-1.5">
                        {phone ? null : (
                          <Button
                            size="sm"
                            busy={first.busy}
                            disabled={first.disabled}
                            onClick={first.run}
                          >
                            {first.label}
                          </Button>
                        )}
                        <ActionMenu
                          label={t('platform.users.actionsFor', { name: destination.name })}
                          items={items}
                        />
                      </div>
                    </Td>
                  </tr>
                  {checking ? (
                    <tr>
                      <Td colSpan={5} className="pt-0 pb-3">
                        <output className="block text-graphite-600">
                          {t('platform.checking')}
                        </output>
                      </Td>
                    </tr>
                  ) : result ? (
                    <tr>
                      <Td colSpan={5} className="pt-0 pb-3">
                        <output
                          className={`block break-words ${result.ok ? 'text-mark-800' : 'text-strike-700'}`}
                        >
                          {result.ok
                            ? t('platform.backups.destinations.testPassed', {
                                message: result.message,
                              })
                            : t('platform.backups.destinations.testFailed', {
                                message: result.message,
                              })}
                        </output>
                      </Td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}

      {editing ? (
        <BackupDestinationDialog
          destination={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('platform.backups.destinations.deleteTitle', { name: deleting.name })}
          description={t('platform.backups.destinations.deleteBody')}
          confirmLabel={t('common.delete')}
          destructive
          pending={pending === 'delete'}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setPending('delete');
            try {
              await platformApi.deleteBackupDestination(deleting.id);
              toast.success(t('platform.backups.destinations.deleted'));
              setDeleting(null);
              await refresh();
            } catch (caught) {
              report(caught);
            } finally {
              setPending(null);
            }
          }}
        />
      ) : null}
      {disconnecting ? (
        <ConfirmDialog
          title={t('platform.backups.destinations.disconnectTitle', { name: disconnecting.name })}
          description={t('platform.backups.destinations.disconnectBody')}
          confirmLabel={t('platform.backups.destinations.disconnect')}
          destructive={false}
          pending={pending === 'disconnect'}
          onClose={() => setDisconnecting(null)}
          onConfirm={async () => {
            setPending('disconnect');
            try {
              await platformApi.disconnectBackupDestination(disconnecting.id);
              toast.success(t('platform.backups.destinations.disconnected'));
              setDisconnecting(null);
              await refresh();
            } catch (caught) {
              report(caught);
            } finally {
              setPending(null);
            }
          }}
        />
      ) : null}
    </Card>
  );
}

/* ── Runs ────────────────────────────────────────────────────────────────── */

const RUN_TONES: Record<BackupRunStatus, Tone> = {
  queued: 'neutral',
  running: 'pen',
  succeeded: 'mark',
  failed: 'strike',
};

function RunsTable({ runs }: { runs: BackupRunDto[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [open, setOpen] = useState<number | null>(null);

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('platform.backups.runs.title')}
        hint={runs.length > 0 ? t('platform.backups.runs.downloadNote') : undefined}
        divided
      />
      {runs.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">{t('platform.backups.runs.empty')}</p>
      ) : (
        <Table label={t('platform.backups.runs.title')}>
          <thead>
            <tr>
              <Th>{t('platform.backups.runs.when')}</Th>
              <Th>{t('platform.backups.runs.result')}</Th>
              <Th className="max-md:hidden">{t('platform.backups.runs.started')}</Th>
              <Th className="max-md:hidden">{t('platform.backups.runs.destination')}</Th>
              <Th end className="max-md:hidden">
                {t('platform.backups.runs.size')}
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {runs.map((run) => {
              const expanded = open === run.id;
              const toggle = () => setOpen(expanded ? null : run.id);
              const when = format.dateTime(run.slotAt ?? run.createdAt);
              const started =
                run.trigger === 'schedule'
                  ? t('platform.backups.runs.scheduled')
                  : run.requestedBy
                    ? t('platform.backups.runs.requestedBy', { name: run.requestedBy })
                    : t('platform.backups.runs.manual');
              const size = run.totalBytes > 0 ? bytes(run.totalBytes, format) : '';
              return (
                <Fragment key={run.id}>
                  <tr
                    onClick={(event) => {
                      if (!(event.target as HTMLElement).closest('button')) toggle();
                    }}
                    className={`cursor-pointer hover:bg-graphite-50 ${expanded ? '[&>td]:border-b-0' : ''}`}
                  >
                    <Td>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${when}, ${started}`}
                        onClick={toggle}
                        className="-ms-1.5 inline-flex items-center gap-1 text-start font-medium text-ink tabular-nums pointer-coarse:py-1.5"
                      >
                        <Icon
                          name={expanded ? 'chevronDown' : 'chevronRight'}
                          size={16}
                          className="text-graphite-500"
                        />
                        {when}
                      </button>
                      <span className="mt-0.5 block ps-3.5 text-xs text-graphite-500 md:hidden">
                        {started}
                        <span className="block">
                          {[run.destinationName, size].filter(Boolean).join(', ')}
                        </span>
                        {run.attempts > 1 ? (
                          <span className="block">
                            {t('platform.backups.runs.attempts', { count: run.attempts })}
                          </span>
                        ) : null}
                      </span>
                    </Td>
                    <Td>
                      <StatusDot tone={RUN_TONES[run.status]}>
                        {t(`platform.backups.runs.statuses.${run.status}`)}
                      </StatusDot>
                      {run.error ? (
                        <span className="mt-0.5 block max-w-md ps-3.75 text-strike-700">
                          {run.error}
                        </span>
                      ) : null}
                      {run.removedAt ? (
                        <span className="mt-0.5 block ps-3.75 text-xs text-graphite-500">
                          {t('platform.backups.runs.removed')}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="max-md:hidden">
                      {started}
                      {run.attempts > 1 ? (
                        <span className="block text-xs text-graphite-500">
                          {t('platform.backups.runs.attempts', { count: run.attempts })}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="max-md:hidden">{run.destinationName}</Td>
                    <Td end className="whitespace-nowrap max-md:hidden">
                      {size}
                    </Td>
                  </tr>
                  {expanded ? (
                    <tr>
                      <Td colSpan={5} className="pt-1 pb-5">
                        <RunItems run={run} />
                      </Td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function RunItems({ run }: { run: BackupRunDto }) {
  const { t } = useTranslation();
  const toast = useToast();
  const report = useErrorReporter();
  const format = useFormat();
  const [pending, setPending] = useState<number | null>(null);

  const download = async (item: BackupItemDto) => {
    setPending(item.id);
    try {
      const link = await platformApi.backupDownload(item.id);
      toast.success(t('platform.backups.runs.downloadStarted', { name: link.fileName }));
      browserNavigation.assign(link.url);
    } catch (caught) {
      report(caught);
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="max-w-2xl sm:ps-3.5">
      <h3 className="text-xs font-medium text-graphite-600">{t('platform.backups.runs.items')}</h3>
      {run.prefix ? (
        <p className="mt-0.5 font-mono text-xs wrap-anywhere text-graphite-500">{run.prefix}</p>
      ) : null}
      <ul className="mt-2 divide-y divide-rule-subtle border-y border-rule-subtle">
        {run.items.map((item) => {
          const what = t(`platform.backups.runs.itemKinds.${item.kind}`, {
            clinic: item.clinicCode ?? '',
          });
          return (
            <li
              key={item.id}
              className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-0.5 py-1"
            >
              <span className="min-w-0 flex-1 basis-32 break-words text-ink">{what}</span>
              {item.status === 'succeeded' ? (
                <>
                  <span className="text-end text-graphite-600 tabular-nums">
                    {bytes(item.sizeBytes ?? 0, format)}
                  </span>
                  {!run.removedAt ? (
                    <Button
                      size="sm"
                      busy={pending === item.id}
                      aria-label={t('platform.backups.runs.downloadItem', { item: what })}
                      onClick={() => void download(item)}
                    >
                      {t('platform.backups.runs.download')}
                    </Button>
                  ) : null}
                </>
              ) : item.status === 'pending' && active(run.status) ? (
                <span className="text-graphite-500">{t('platform.backups.runs.itemPending')}</span>
              ) : (
                <span className="basis-full text-strike-700">
                  {item.error ?? t('platform.backups.runs.notBackedUp')}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ── helpers ─────────────────────────────────────────────────────────────── */

const active = (status: BackupRunStatus) => status === 'queued' || status === 'running';

/** The server's BackupConnectErrors: why a sign-in came back without connecting. */
const CONNECT_ERRORS = ['invalid', 'used', 'expired', 'denied', 'incomplete', 'refused'] as const;
type ConnectError = (typeof CONNECT_ERRORS)[number];

/** 1,284 bytes → "1.3 KB", in the portal's number format. */
function bytes(value: number, format: Formatter): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }

  return `${format.number(size.toFixed(unit === 0 ? 0 : 1), { decimals: unit === 0 ? 0 : 1 })} ${units[unit]}`;
}

/** "01:00" UTC as a moment, on a given day or today. */
function momentAt(utc: string, day: string | null = null): Date | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(utc.trim());
  if (!match) return null;
  const date = day ? new Date(day) : new Date();
  date.setUTCHours(Number(match[1]), Number(match[2]), 0, 0);
  return date;
}

/** "01:00" UTC on the portal's clock, like every other time on this page. */
function portalTime(utc: string, format: Formatter, day: string | null = null): string {
  const date = momentAt(utc, day);
  return date ? format.time(date) : '';
}

/** "01:00" UTC on the clock of the computer in front of the reader, wherever that is. */
function readerTime(utc: string): string {
  const date = momentAt(utc);
  return date
    ? new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(date)
    : '';
}
