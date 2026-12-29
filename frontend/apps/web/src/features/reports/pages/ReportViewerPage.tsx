import { useMemo, useState } from 'react';
import { Grid } from '@medicore/data-grid';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router';
import { toApiError } from '@/api/client';
import { Button, IconButton } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusMessage } from '@/components/ui/StatusMessage';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { routePath } from '@/routes/access';
import { useTabTitle } from '@/tabs/hooks';
import { useFormat } from '@/utils/format';
import {
  exportReport,
  reportLookup,
  useReportCatalog,
  useReportFavorites,
  useReportRun,
  useSaveFavorites,
} from '../api';
import { columnLabel, formatCell, reportDescription, reportName, toGridColumns } from '../cells';
import { chartOf } from '../chart';
import { saveReport, type ReportFileKind } from '../exports';
import { ReportChartView } from '../components/ReportChartView';
import { ReportFigures } from '../components/ReportFigures';
import { RunReportDialog } from '../components/RunReportDialog';
import { rememberRun, runFromSearch, searchFromRun, type ReportRun } from '../run';
import { PICKER_FIELDS } from '../schema';
import { PICKER_KINDS, type ReportDescriptorDto, type ReportRow } from '../types';

/** A short table is as tall as its rows; a longer one fills the screen and scrolls under its headings. */
const SHORT_TABLE = 12;
const TALLEST_BODY = 640;

/** A run's choices, as a reader wants them: named, not as ids. */
interface Described {
  label: string;
  value: string;
}

/**
 * `/reports/:reportId`: one report, run, in its own tab. It reads downwards: what it was asked,
 * the figures somebody wants first, the picture, then the rows. The table sorts, filters and hides
 * columns like every grid in the product, because it IS that grid; and the choices it ran with are
 * always on screen, so nobody is left guessing which month it was.
 *
 * The choices travel in the address (docs/10 §3): a restored tab runs the
 * same report again, with "This month" re-read against today, and a link to it
 * can be shared. Opened with none, it runs with the report's own defaults.
 */
export default function ReportViewerPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const location = useLocation();
  const reportId = useParams().reportId ?? '';
  const { user } = useAuth();
  const report = useErrorReporter();
  const catalog = useReportCatalog();
  const favorites = useReportFavorites();
  const saveFavorites = useSaveFavorites();
  const today = format.today();

  const descriptor = catalog.data?.reports.find((r) => r.id === reportId) ?? null;
  const canExport = catalog.data?.canExport ?? false;
  const run = useMemo(
    () => (descriptor ? runFromSearch(descriptor, location.search, today) : null),
    [descriptor, location.search, today],
  );
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);
  const [exporting, setExporting] = useState<ReportFileKind | null>(null);
  const result = useReportRun(reportId, run, attempt);
  const described = useDescribed(descriptor, run);
  useTabTitle(descriptor ? reportName(descriptor) : null);

  const data = result.data;
  const columns = useMemo(() => (data ? toGridColumns(data.columns) : []), [data]);
  // Report rows have no id of their own; their place in this run is one.
  const rows = useMemo(
    () => (data ? data.rows.map((row, index): ReportRow => ({ ...row, gridRowIndex: index })) : []),
    [data],
  );
  const footer = useMemo(
    () =>
      data
        ? data.columns
            .filter((column) => column.total && !column.hidden && data.totals[column.key] != null)
            .map((column) => ({
              label: columnLabel(column),
              value: formatCell(column.type, data.totals[column.key]),
            }))
        : [],
    [data],
  );

  const starred = (favorites.data ?? []).includes(reportId);
  const toggleStar = () =>
    saveFavorites.mutate(
      starred
        ? (favorites.data ?? []).filter((id) => id !== reportId)
        : [...(favorites.data ?? []), reportId],
    );

  const rerun = (next: ReportRun) => {
    setAsking(false);
    if (user) rememberRun(user.id, reportId, next);
    const search = searchFromRun(next);
    // The same choices again are a fresh run, not a no-op navigation.
    if (search === location.search) setAttempt((value) => value + 1);
    else navigate({ pathname: location.pathname, search });
  };

  const save = async (kind: ReportFileKind) => {
    if (!descriptor || !run) return;
    setExporting(kind);
    try {
      const exported = await exportReport(reportId, run.args);
      await saveReport(kind, {
        result: exported,
        subtitle: described.map((item) => `${item.label}: ${item.value}`).join(' · '),
        totalLabel: t('reports.viewer.total'),
      });
    } catch (error) {
      report(error);
    } finally {
      setExporting(null);
    }
  };

  /* ── The report is not one this user may run (or not one at all) ────────── */

  if (catalog.isSuccess && !descriptor) {
    return (
      <StatusMessage
        title={t('reports.viewer.notAvailable')}
        actions={
          <Button onClick={() => navigate(routePath('reports'))}>{t('reports.viewer.back')}</Button>
        }
      >
        {t('reports.viewer.notAvailableBody')}
      </StatusMessage>
    );
  }

  const error = result.isError ? toApiError(result.error) : null;
  const fieldErrors = error?.fields ? Object.values(error.fields).flat() : [];
  const asks = (descriptor?.parameters.length ?? 0) > 0;
  const name = descriptor ? reportName(descriptor) : '';
  const canSave = data !== undefined && data.rows.length > 0;
  // With a picture above it, or only a few rows, the table is part of the page and scrolls with it.
  const flows = !data || data.rows.length <= SHORT_TABLE || chartOf(data) !== null;

  return (
    <div className={flows ? 'space-y-5' : 'flex h-full min-h-0 flex-col gap-5'}>
      <div className="space-y-4">
        <PageHeader
          parent={{ to: routePath('reports'), label: t('nav.reports') }}
          title={descriptor ? name : <Skeleton className="h-7 w-64" />}
          subtitle={
            data && !error
              ? [
                  data.truncated
                    ? t('reports.viewer.rowsOf', {
                        count: data.rows.length,
                        total: format.number(data.totalRows),
                      })
                    : data.rows.length > 0
                      ? t('reports.viewer.rows', { count: data.rows.length })
                      : null,
                  data.generatedBy
                    ? t('reports.viewer.generated', {
                        when: format.dateTime(data.generatedAt),
                        who: data.generatedBy,
                      })
                    : t('reports.viewer.generatedAt', { when: format.dateTime(data.generatedAt) }),
                ]
                  .filter((part) => part !== null)
                  .join(' · ')
              : // The line keeps its place while the report runs, so nothing jumps when it arrives.
                error
                ? undefined
                : '\u00a0'
          }
          actions={
            descriptor ? (
              <>
                <IconButton
                  icon={starred ? 'starFilled' : 'star'}
                  label={starred ? t('reports.unstar', { name }) : t('reports.star', { name })}
                  aria-pressed={starred}
                  size="sm"
                  className={starred ? '[&_svg]:text-pen-600' : ''}
                  onClick={toggleStar}
                />
                <IconButton
                  icon="refresh"
                  label={t('reports.viewer.runAgain')}
                  size="sm"
                  disabled={!run || result.isFetching}
                  className={result.isFetching ? '[&_svg]:animate-spin' : ''}
                  onClick={() => setAttempt((value) => value + 1)}
                />
                {canExport
                  ? SAVES.map(({ kind, label }) => (
                      <Button
                        key={kind}
                        size="sm"
                        aria-label={kind === 'excel' ? t('reports.viewer.excel') : undefined}
                        busy={exporting === kind}
                        disabled={!canSave || exporting !== null}
                        onClick={() => void save(kind)}
                      >
                        {t(label)}
                      </Button>
                    ))
                  : null}
              </>
            ) : null
          }
        />

        {descriptor && !asks ? (
          <p className="max-w-4xl text-sm text-graphite-600">{reportDescription(descriptor)}</p>
        ) : null}
        {asks ? (
          <div className="flex flex-wrap items-center gap-x-6 text-sm">
            <dl className="flex flex-wrap gap-x-6 gap-y-1.5">
              {described.map((item) => (
                <div key={item.label} className="flex gap-2">
                  <dt className="text-graphite-500">{item.label}</dt>
                  <dd className="text-ink">{item.value}</dd>
                </div>
              ))}
            </dl>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setAsking(true)}
              className="-mx-3"
            >
              {t('reports.viewer.change')}
            </Button>
          </div>
        ) : null}
      </div>

      {result.isFetching && !data ? (
        <ResultSkeleton />
      ) : error ? (
        <Notice
          tone="strike"
          live="alert"
          title={error.fields ? t('reports.viewer.badChoices') : t('reports.viewer.failed')}
          className="max-w-4xl"
        >
          {fieldErrors.length > 0 ? fieldErrors.join(' ') : error.message}
        </Notice>
      ) : data ? (
        <div
          className={`transition-opacity ${result.isFetching ? 'opacity-60' : ''} ${
            flows ? 'space-y-6' : 'flex min-h-0 flex-1 flex-col gap-5'
          }`}
        >
          {data.rows.length > 0 || data.summary.some((figure) => Number(figure.value) !== 0) ? (
            <ReportFigures figures={data.summary} />
          ) : null}

          {data.note ? (
            data.truncated ? (
              <Notice tone="flag">{data.note}</Notice>
            ) : (
              <p className="max-w-4xl text-sm text-graphite-600">{data.note}</p>
            )
          ) : null}

          <ReportChartView result={data} />

          {data.rows.length === 0 ? (
            <EmptyState
              title={t('reports.viewer.emptyTitle')}
              body={asks ? t('reports.viewer.emptyBody') : undefined}
              className="border-t border-rule"
            />
          ) : (
            <div
              className={`overflow-hidden rounded-lg border border-rule bg-surface ${
                flows ? '' : 'min-h-96 flex-1'
              }`}
            >
              <Grid
                // A new run is a new table: remount, so the last run's sorting and
                // header filters do not silently apply to this one.
                key={data.generatedAt}
                data={rows}
                columns={columns}
                getRowId={(row: ReportRow) => String(row.gridRowIndex)}
                headerSearch
                columnChooser
                // Paged, always: the page bar is where the grid shows the server's
                // totals, over the whole result and not the rows on this page.
                pagination
                pageSize={100}
                footerStats={footer}
                autoHeight={flows}
                maxBodyHeight={TALLEST_BODY}
                emptyMessage={t('reports.viewer.emptyTitle')}
              />
            </div>
          )}
        </div>
      ) : null}

      {asking && descriptor ? (
        <RunReportDialog
          report={descriptor}
          initial={run}
          onClose={() => setAsking(false)}
          onRun={rerun}
        />
      ) : null}
    </div>
  );
}

/** What a report leaves as, one press each. */
const SAVES = [
  { kind: 'excel', label: 'reports.viewer.excelShort' },
  { kind: 'pdf', label: 'reports.viewer.pdf' },
  { kind: 'print', label: 'reports.viewer.print' },
] as const satisfies ReadonlyArray<{ kind: ReportFileKind; label: string }>;

function ResultSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="flex gap-12">
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
      </div>
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

/** The run's choices in words: dates and presets written out, ids named through the pickers. */
function useDescribed(report: ReportDescriptorDto | null, run: ReportRun | null): Described[] {
  const { t } = useTranslation();
  const format = useFormat();
  const pickers = useMemo(
    () =>
      report && run
        ? PICKER_KINDS.filter((kind) => report.parameters.some((p) => p.kind === kind)).map(
            (kind) => ({
              kind,
              id: run.args[PICKER_FIELDS[kind]] ?? '',
            }),
          )
        : [],
    [report, run],
  );
  const names = useQueries({
    queries: pickers.map(({ kind, id }) => ({
      queryKey: ['reports', 'label', { kind, id }] as const,
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (await reportLookup(kind).resolveOptions([id], signal))[0]?.label ?? `#${id}`,
      enabled: id !== '',
      staleTime: 5 * 60_000,
    })),
  });

  if (!report || !run) return [];
  const out: Described[] = [];
  for (const parameter of report.parameters) {
    const label = t(`reports.params.${parameter.kind}`);
    const args = run.args;
    switch (parameter.kind) {
      case 'dateRange':
        out.push({
          label,
          value:
            args.from && args.to
              ? `${args.from === args.to ? format.date(args.from) : `${format.date(args.from)} – ${format.date(args.to)}`}${
                  run.preset ? ` (${t(`reports.presets.${run.preset}`)})` : ''
                }`
              : t('reports.presets.any'),
        });
        break;
      case 'date':
        out.push({ label, value: args.on ? format.date(args.on) : t('reports.presets.today') });
        break;
      case 'month':
        if (args.month) out.push({ label, value: format.month(args.month) });
        break;
      default: {
        const index = pickers.findIndex((picker) => picker.kind === parameter.kind);
        const picker = pickers[index];
        if (!picker) break;
        out.push({
          label,
          value: picker.id ? (names[index]?.data ?? '…') : t(`reports.dialog.any.${picker.kind}`),
        });
      }
    }
  }

  return out;
}
