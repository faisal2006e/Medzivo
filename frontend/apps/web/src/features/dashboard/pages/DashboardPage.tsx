import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { API } from '@/api/endpoints';
import { LookupFilter } from '@/components/grid/filters';
import { useScreenRefresh } from '@/components/screen/ScreenRefresh';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Segmented } from '@/components/ui/Segmented';
import { Skeleton } from '@/components/ui/Skeleton';
import { presetRange, type RangePreset } from '@/features/reports/dates';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES } from '@/routes/access';
import type { DashboardChartsDto, DashboardSliceDto, DashboardSummaryDto } from '@/types/api';
import { useFormat, type Formatter } from '@/utils/format';
import { useDashboardCharts, useDashboardSummary, type DashboardRange } from '../api';
import { BarList, ColumnChart } from '../charts';
import { workLinks } from '../links';

const PERIODS = ['today', 'week', 'month', 'lastMonth', 'year'] as const satisfies readonly RangePreset[];
type Period = (typeof PERIODS)[number];

/**
 * `/dashboard` (Dashboard.View): two questions, side by side. What is waiting for somebody now, as a
 * list to work down; and how the clinic has been doing, over a period the reader picks. Every line and
 * chart is there only for someone who may see what it counts.
 */
export default function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const format = useFormat();
  const today = format.today();
  const [period, setPeriod] = useState<Period>('month');
  const [branchId, setBranchId] = useState('');
  const periods = PERIODS.map((value) => ({ value, label: t(`reports.presets.${value}`) }));
  const range = useMemo<DashboardRange>(
    () => ({ ...presetRange(period, today), branchId }),
    [period, today, branchId],
  );
  const summary = useDashboardSummary(range);
  const charts = useDashboardCharts(range);
  const screen = useScreenRefresh(summary, charts);
  const work = summary.data ? workOf(summary.data, workLinks(today, branchId)) : [];
  const nothing =
    summary.data && work.length === 0 && !summary.data.patients && !summary.data.clinical;

  return (
    <div className="space-y-6">
      <PageHeader
        onRefresh={screen.refresh}
        refreshing={screen.refreshing}
        title={t('dashboard.title')}
        subtitle={format.longDate(today)}
        actions={
          (user?.branches.length ?? 0) > 1 ? (
            <LookupFilter
              label={t('dashboard.allBranches')}
              endpoint={API.BRANCHES.LOOKUP}
              value={branchId}
              onChange={setBranchId}
            />
          ) : null
        }
      />
      {summary.isError ? (
        <ErrorState
          error={summary.error}
          onRetry={() => void summary.refetch()}
          retrying={summary.isFetching}
        />
      ) : nothing ? (
        <Notice title={t('dashboard.nothingTitle')}>{t('dashboard.nothingBody')}</Notice>
      ) : (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[21rem_minmax(0,1fr)]">
          {summary.isPending || work.length > 0 ? (
            <section aria-labelledby="dashboard-now">
              <h2 id="dashboard-now" className="flex h-8 items-center text-md font-semibold text-ink">
                {t('dashboard.now')}
              </h2>
              {summary.isPending ? (
                <div className="mt-2 space-y-px" aria-hidden>
                  {Array.from({ length: 7 }, (_, index) => (
                    <Skeleton key={index} className="h-12" />
                  ))}
                </div>
              ) : (
                <WorkList lines={work} format={format} />
              )}
            </section>
          ) : null}

          <section
            aria-labelledby="dashboard-period"
            className="min-w-0 xl:border-s xl:border-rule xl:ps-10"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <h2 id="dashboard-period" className="text-md font-semibold text-ink max-sm:sr-only">
                {t(`reports.presets.${period}`)}
              </h2>
              {/* Five periods side by side are wider than a phone, where they are a list. */}
              <div className="max-sm:hidden">
                <Segmented
                  size="sm"
                  label={t('dashboard.period')}
                  options={periods}
                  value={period}
                  onChange={setPeriod}
                />
              </div>
              <div className="sm:hidden">
                <SearchableSelect
                  size="sm"
                  aria-label={t('dashboard.period')}
                  searchable={false}
                  options={periods}
                  value={period}
                  onChange={(value) => setPeriod(value as Period)}
                  triggerClassName="min-w-[9rem]"
                />
              </div>
            </div>
            {summary.data ? <Figures summary={summary.data} format={format} /> : <Skeleton className="mt-5 h-12 w-80" />}
            {charts.data ? (
              <Charts charts={charts.data} busy={charts.isFetching} format={format} />
            ) : charts.isPending ? (
              <Skeleton className="mt-6 h-[240px]" />
            ) : charts.isError ? (
              <ErrorState
                error={charts.error}
                onRetry={() => void charts.refetch()}
                retrying={charts.isFetching}
              />
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}

interface WorkLine {
  key: 'appointments' | 'waiting' | 'unsigned' | 'followUps' | 'openTests' | 'toVerify';
  count: number;
  /** The part of the count that says more: how many are yours, late or urgent. */
  detail: { key: 'completed' | 'inConsultation' | 'mine' | 'overdue' | 'urgent' | 'unseen'; count: number };
  /** That part waits for you (`flag`), or is late (`strike`), as in the list it leads to. */
  tone?: 'flag' | 'strike';
  to: string;
}

/** What the clinic's day still asks for, in the order a day runs. Not tied to the period. */
function workOf(
  { today, clinical, laboratory }: DashboardSummaryDto,
  links: ReturnType<typeof workLinks>,
): WorkLine[] {
  const lines: WorkLine[] = [];
  if (today) {
    lines.push(
      {
        key: 'appointments',
        count: today.appointments,
        detail: { key: 'completed', count: today.completed },
        to: links.appointments,
      },
      {
        key: 'waiting',
        count: today.waiting,
        detail: { key: 'inConsultation', count: today.inConsultation },
        to: links.waiting,
      },
    );
  }
  if (clinical) {
    lines.push(
      {
        key: 'unsigned',
        count: clinical.unsigned,
        detail: { key: 'mine', count: clinical.myUnsigned },
        tone: 'flag',
        to: links.unsigned,
      },
      {
        key: 'followUps',
        count: clinical.followUpsDue + clinical.followUpsOverdue,
        detail: { key: 'overdue', count: clinical.followUpsOverdue },
        tone: 'strike',
        to: links.followUps,
      },
    );
  }
  if (laboratory) {
    lines.push(
      {
        key: 'openTests',
        count: laboratory.open,
        detail: { key: 'urgent', count: laboratory.urgent },
        tone: 'flag',
        to: links.openTests,
      },
      {
        key: 'toVerify',
        count: laboratory.awaitingVerification,
        detail: { key: 'unseen', count: laboratory.myUnseen },
        tone: 'flag',
        to: links.toVerify,
      },
    );
  }
  return lines;
}

function WorkList({ lines, format }: { lines: WorkLine[]; format: Formatter }) {
  const { t } = useTranslation();
  return (
    <ul className="mt-2 divide-y divide-rule-subtle border-y border-rule">
      {lines.map((line) => (
        <li key={line.key}>
          <Link
            to={line.to}
            className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-baseline gap-x-3 px-1 py-2.5 hover:bg-graphite-50 focus-visible:outline-offset-[-2px]"
          >
            <span
              className={`text-end text-lg font-semibold tabular-nums ${line.count > 0 ? 'text-ink' : 'text-graphite-500'}`}
            >
              {format.number(line.count)}
            </span>
            <span className="min-w-0">
              <span className="block text-base font-medium text-ink">
                {t(`dashboard.work.${line.key}`)}
              </span>
              {line.detail.count > 0 ? (
                <span
                  className={`block text-sm ${
                    line.tone === 'strike'
                      ? 'text-strike-700'
                      : line.tone === 'flag'
                        ? 'text-flag-700'
                        : 'text-graphite-500'
                  }`}
                >
                  {t(`dashboard.kpi.${line.detail.key}`, { count: line.detail.count })}
                </span>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Percentage change from `previous` to `current`, or null when there was nothing to compare with. */
export const changeOf = (current: number, previous: number): number | null =>
  previous === 0 ? null : ((current - previous) / previous) * 100;

/** The period's two figures, each with how it compares, as plain text over the chart. */
function Figures({ summary, format }: { summary: DashboardSummaryDto; format: Formatter }) {
  const { t } = useTranslation();
  const { clinical, patients } = summary;
  const against = (current: number, previous: number) => {
    const change = changeOf(current, previous);
    return change === null
      ? t('dashboard.kpi.noComparison')
      : t(change >= 0 ? 'dashboard.kpi.up' : 'dashboard.kpi.down', {
          percent: format.number(Math.abs(change), { decimals: 0 }),
        });
  };
  const figures = [
    clinical && {
      label: t('dashboard.kpi.consultations'),
      value: clinical.consultations,
      note: against(clinical.consultations, clinical.previousConsultations),
      to: ROUTES.encounters.path,
    },
    patients && {
      label: t('dashboard.kpi.newPatients'),
      value: patients.new,
      note: `${against(patients.new, patients.previousNew)}; ${t('dashboard.kpi.allPatients', { count: patients.total })}`,
      to: ROUTES.patients.path,
    },
  ].filter((figure) => figure != null);
  if (figures.length === 0) return null;
  return (
    <dl className="mt-5 flex flex-wrap gap-x-12 gap-y-4">
      {figures.map((figure) => (
        <div key={figure.to}>
          <dt className="text-sm text-graphite-600">
            <Link to={figure.to} className="hover:text-ink hover:underline">
              {figure.label}
            </Link>
          </dt>
          <dd>
            <span className="text-xl font-semibold text-ink tabular-nums">
              {format.number(figure.value)}
            </span>
            <span className="ms-2.5 text-sm text-graphite-500">{figure.note}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Charts({
  charts,
  busy,
  format,
}: {
  charts: DashboardChartsDto;
  busy: boolean;
  format: Formatter;
}) {
  const { t } = useTranslation();
  const monthly = charts.period.granularity === 'month';
  const months = format.monthNames('short');
  const label = (period: string) =>
    monthly
      ? `${months[Number(period.slice(5, 7)) - 1] ?? period} ${period.slice(2, 4)}`
      : format.shortDate(period);
  const count = (value: number) => format.number(value, { decimals: 0 });
  const title = t(
    monthly ? 'dashboard.charts.consultationsByMonth' : 'dashboard.charts.consultationsByDay',
  );
  const list = (
    key: 'appointments' | 'diagnoses' | 'doctors',
    slices: DashboardSliceDto[] | null,
    name = (slice: DashboardSliceDto) => slice.name,
  ) =>
    slices ? (
      <Chart title={t(`dashboard.charts.${key}`)} empty={slices.length === 0}>
        <BarList
          label={t(`dashboard.charts.${key}`)}
          items={slices.map((slice) => ({
            key: slice.name,
            label: name(slice),
            value: slice.count,
            display: count(slice.count),
          }))}
        />
      </Chart>
    ) : null;
  return (
    <div className={`mt-7 space-y-8 ${busy ? 'opacity-60' : ''}`}>
      {charts.consultations ? (
        <Chart title={title} empty={!charts.consultations.some((point) => point.count > 0)}>
          <ColumnChart
            points={charts.consultations.map((point) => ({
              key: point.period,
              label: label(point.period),
              values: [point.count],
            }))}
            series={[{ name: t('dashboard.kpi.consultations'), tone: 'pen' }]}
            formatValue={count}
            caption={title}
          />
        </Chart>
      ) : null}
      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2 2xl:grid-cols-3">
        {list('appointments', charts.appointments, (slice) =>
          t(`appointments.statuses.${slice.name as 'scheduled'}`),
        )}
        {list('diagnoses', charts.diagnoses)}
        {list('doctors', charts.doctors)}
      </div>
    </div>
  );
}

function Chart({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0">
      <h3 className="mb-3 text-sm font-medium text-graphite-800">{title}</h3>
      {empty ? <p className="text-sm text-graphite-500">{t('dashboard.charts.none')}</p> : children}
    </div>
  );
}
