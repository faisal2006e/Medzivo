import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Section } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { ClinicAccess, ClinicStatusDot, Figure } from '../components/PlatformBits';
import {
  CLINIC_STATUSES,
  type ClinicListItem,
  type PlanRequestDto,
  type PlatformDashboardDto,
} from '../types';

/** Medzivo at a glance (docs/20 §8): what waits for somebody here, then how many clinics there are and what they bring in. */
export default function DashboardPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery({
    queryKey: platformKeys.dashboard(),
    queryFn: ({ signal }) => platformApi.dashboard(signal),
  });
  const planRequests = useQuery({
    queryKey: platformKeys.planRequests(),
    queryFn: ({ signal }) => platformApi.waitingPlanRequests(signal),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.dashboard.title')}
        subtitle={format.longDate(format.today())}
      />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[21rem_minmax(0,1fr)]">
          <section aria-labelledby="platform-now">
            <h2 id="platform-now" className="text-md font-semibold text-ink">
              {t('platform.dashboard.now')}
            </h2>
            <WorkList dashboard={query.data} planRequests={planRequests} />
          </section>

          <div className="min-w-0 xl:border-s xl:border-rule xl:ps-10">
            <Section title={t('platform.dashboard.clinics')}>
              {query.data ? (
                <Totals dashboard={query.data} />
              ) : (
                <Skeleton className="h-24 w-80 max-w-full" />
              )}
            </Section>
            {query.data ? (
              <>
                {planRequests.data && planRequests.data.length > 0 ? (
                  <Section title={t('platform.planRequests.title')}>
                    <PlanRequestRows requests={planRequests.data} />
                  </Section>
                ) : null}
                {query.data.pastDue.length > 0 ? (
                  <Section title={t('platform.dashboard.pastDue')}>
                    <ClinicRows clinics={query.data.pastDue} />
                  </Section>
                ) : null}
                {query.data.trialsEnding.length > 0 ? (
                  <Section title={t('platform.dashboard.trialsEnding')}>
                    <ClinicRows clinics={query.data.trialsEnding} />
                  </Section>
                ) : null}
                {query.data.recent.length > 0 ? (
                  <Section title={t('platform.dashboard.recent')}>
                    <ClinicRows
                      clinics={query.data.recent}
                      detail={(clinic) =>
                        t('platform.dashboard.createdOn', { date: format.date(clinic.createdAt) })
                      }
                    />
                  </Section>
                ) : null}
              </>
            ) : (
              <Section title={t('platform.dashboard.recent')}>
                <Rows count={5} />
              </Section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** What a list looks like before it arrives. */
function Rows({ count }: { count: number }) {
  return (
    <div className="animate-late space-y-2" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-9" />
      ))}
    </div>
  );
}

/** One part of the portal's answer: here, on its way, or not to be had just now. */
interface Answer<T> {
  data: T | undefined;
  isError: boolean;
}

interface WorkLine {
  key: 'transfers' | 'planRequests' | 'unpaid' | 'trialsEnding' | 'signUps' | 'backups';
  /** Null while the answer is on its way, or could not be had. */
  count: number | null;
  failed?: boolean;
  detail?: string | undefined;
  /** Waits for Medzivo itself: said in amber. */
  warn?: boolean;
  to: string;
}

/** What Medzivo's own staff should look at, the money first. Each line opens where it is dealt with. */
function WorkList({
  dashboard,
  planRequests,
}: {
  dashboard: PlatformDashboardDto | undefined;
  planRequests: Answer<PlanRequestDto[]>;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const transfers = useQuery({
    queryKey: platformKeys.transfers(),
    queryFn: ({ signal }) => platformApi.waitingTransfers(signal),
  });
  const signUps = useQuery({
    queryKey: platformKeys.signUps(),
    queryFn: ({ signal }) => platformApi.signUps(signal),
  });
  const backups = useQuery({
    queryKey: platformKeys.backups(),
    queryFn: ({ signal }) => platformApi.backups(signal),
  });

  const unpaid = dashboard ? dashboard.clinics.pastDue + dashboard.clinics.readOnly : null;
  const asked = planRequests.data;
  const lastRun = backups.data?.runs[0];
  const backupTrouble = backups.data
    ? backups.data.problem
      ? t('platform.dashboard.backupsCannotRun')
      : backups.data.overdue
        ? t('platform.dashboard.backupsOverdue')
        : lastRun?.status === 'failed'
          ? t('platform.dashboard.backupFailed')
          : null
    : undefined;
  const lastGood = backups.data?.lastSucceeded?.finishedAt;

  const lines: WorkLine[] = [
    {
      key: 'transfers',
      count: transfers.data?.length ?? null,
      failed: transfers.isError,
      detail: transfers.data?.[0]?.clinicName,
      warn: true,
      to: '/payments',
    },
    {
      key: 'planRequests',
      count: asked?.length ?? null,
      failed: planRequests.isError,
      detail: asked?.[0]?.clinicName,
      warn: true,
      to: asked?.[0] ? `/clinics/${asked[0].clinicId}?tab=billing` : '/clinics',
    },
    {
      key: 'unpaid',
      count: unpaid,
      detail: dashboard?.clinics.readOnly
        ? t('platform.dashboard.alreadyReadOnly', { count: dashboard.clinics.readOnly })
        : undefined,
      warn: true,
      to: `/clinics?status=${dashboard && dashboard.clinics.pastDue === 0 && dashboard.clinics.readOnly > 0 ? 'readOnly' : 'pastDue'}`,
    },
    {
      key: 'trialsEnding',
      count: dashboard?.trialsEnding.length ?? null,
      detail: dashboard?.trialsEnding[0]?.name,
      to: '/clinics?status=trial',
    },
    {
      key: 'signUps',
      count: signUps.data?.filter((signUp) => signUp.status === 'waiting').length ?? null,
      failed: signUps.isError,
      to: '/sign-ups',
    },
    {
      key: 'backups',
      count: backupTrouble === undefined ? null : backupTrouble === null ? 0 : 1,
      failed: backups.isError,
      detail:
        backupTrouble ??
        (lastGood
          ? t('platform.dashboard.lastBackup', { when: format.dateTime(lastGood) })
          : undefined),
      warn: Boolean(backupTrouble),
      to: '/backups',
    },
  ];

  return (
    <ul className="mt-3 divide-y divide-rule-subtle border-y border-rule">
      {lines.map((line) => (
        <li key={line.key}>
          <Link
            to={line.to}
            className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-baseline gap-x-3 px-1 py-2.5 hover:bg-graphite-50 focus-visible:outline-offset-[-2px]"
          >
            <span
              className={`text-end text-lg font-semibold tabular-nums ${line.count ? 'text-ink' : 'text-graphite-500'}`}
            >
              {line.count !== null ? (
                format.number(line.count, { decimals: 0 })
              ) : line.failed ? (
                '?'
              ) : (
                <Skeleton className="ms-auto h-4 w-4" />
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-base font-medium text-ink">
                {t(`platform.dashboard.work.${line.key}`)}
              </span>
              {line.failed ? (
                <span className="block text-sm text-graphite-500">{t('errors.loadFailed')}</span>
              ) : line.detail ? (
                <span
                  className={`block truncate text-sm ${line.warn ? 'text-flag-700' : 'text-graphite-500'}`}
                >
                  {line.detail}
                </span>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** How many clinics, what they bring in a month, and how many stand in each state there is one in: a click lists them. */
function Totals({ dashboard }: { dashboard: PlatformDashboardDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <>
      <dl className="flex flex-wrap gap-x-12 gap-y-4">
        <Figure
          label={
            <Link to="/clinics" className="hover:text-ink hover:underline">
              {t('platform.dashboard.total')}
            </Link>
          }
          value={format.number(dashboard.clinics.total, { decimals: 0 })}
        />
        <Figure
          label={t('platform.dashboard.revenue')}
          value={format.money(dashboard.monthlyRevenue)}
          hint={t('platform.dashboard.revenueHint')}
        />
      </dl>
      <ul className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {CLINIC_STATUSES.filter((status) => dashboard.clinics[status] > 0).map((status) => (
          <li key={status}>
            <Link to={`/clinics?status=${status}`} className="hover:underline">
              <ClinicStatusDot status={status} />
              <span className="ms-1.5 font-medium text-ink tabular-nums">
                {format.number(dashboard.clinics[status], { decimals: 0 })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function RuledList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-rule-subtle border-t border-rule text-sm">{children}</ul>;
}

const ROW =
  'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-2 sm:grid-cols-[minmax(0,1fr)_7rem_12rem]';

/** Clinics by name, each with its state and the date that matters. */
function ClinicRows({
  clinics,
  detail,
}: {
  clinics: ClinicListItem[];
  /** Another date than the one its access ends on. */
  detail?: (clinic: ClinicListItem) => string;
}) {
  return (
    <RuledList>
      {clinics.map((clinic) => (
        <li key={clinic.id} className={ROW}>
          <Link
            to={`/clinics/${clinic.id}`}
            className="truncate font-medium text-ink hover:text-pen-700 hover:underline"
          >
            {clinic.name}
          </Link>
          <ClinicStatusDot status={clinic.status} />
          <span className="text-graphite-600 max-sm:col-span-2">
            {detail ? detail(clinic) : <ClinicAccess clinic={clinic} />}
          </span>
        </li>
      ))}
    </RuledList>
  );
}

function PlanRequestRows({ requests }: { requests: PlanRequestDto[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <RuledList>
      {requests.map((request) => (
        <li
          key={request.id}
          className="grid items-baseline gap-x-4 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_12rem]"
        >
          <Link
            to={`/clinics/${request.clinicId}?tab=billing`}
            className="truncate font-medium text-ink hover:text-pen-700 hover:underline"
          >
            {request.clinicName}
          </Link>
          <span className="text-graphite-800">
            {t('platform.planRequests.fromTo', {
              from: request.fromPlanName,
              to: request.planName,
            })}
          </span>
          <span className="text-graphite-600">
            {t('platform.planRequests.askedOn', { date: format.date(request.askedAt) })}
          </span>
        </li>
      ))}
    </RuledList>
  );
}
