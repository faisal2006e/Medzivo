import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button, IconButton } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { routePath } from '@/routes/access';
import { useReportCatalog, useReportFavorites, useSaveFavorites } from '../api';
import { reportDescription, reportName } from '../cells';
import { RunReportDialog } from '../components/RunReportDialog';
import { recentReports, rememberedRun, rememberRun, searchFromRun, type ReportRun } from '../run';
import { REPORT_CATEGORIES, type ReportDescriptorDto } from '../types';

/** As many as fit on one line of words. */
const RECENT_SHOWN = 4;

interface Group {
  key: string;
  title: string;
  reports: ReportDescriptorDto[];
}

/**
 * `/reports`: every report this user may run, as a list to read down. The starred ones stand first,
 * the rest under their area; each says in a line what it answers and opens in a tab of its own. A
 * report nobody granted is not a disabled row: it is simply not here.
 */
export default function ReportsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const userId = user?.id ?? 0;
  const catalog = useReportCatalog();
  const favorites = useReportFavorites();
  const saveFavorites = useSaveFavorites();

  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(() => recentReports(userId));
  const [running, setRunning] = useState<ReportDescriptorDto | null>(null);

  const reports = useMemo(() => catalog.data?.reports ?? [], [catalog.data]);
  const starred = useMemo(() => new Set(favorites.data ?? []), [favorites.data]);
  const term = query.trim();

  const groups = useMemo(() => {
    const wanted = term.toLocaleLowerCase();
    const found = wanted
      ? reports.filter((report) =>
          [
            reportName(report),
            reportDescription(report),
            report.name,
            t(`reports.categories.${report.category}`),
            ...report.keywords,
          ]
            .join(' ')
            .toLocaleLowerCase()
            .includes(wanted),
        )
      : reports;
    // A starred report is listed once, among the starred: the same name twice on a page is a puzzle.
    const all: Group[] = [
      {
        key: 'starred',
        title: t('reports.starred'),
        reports: found.filter((report) => starred.has(report.id)),
      },
      ...REPORT_CATEGORIES.map((category) => ({
        key: category,
        title: t(`reports.categories.${category}`),
        reports: found.filter(
          (report) => report.category === category && !starred.has(report.id),
        ),
      })),
    ];
    return all.filter((group) => group.reports.length > 0);
  }, [reports, starred, term, t]);

  const ranLately = recent
    .map((id) => reports.find((report) => report.id === id))
    .filter((report) => report !== undefined)
    .slice(0, RECENT_SHOWN);

  // Starring moves the row to another group, which would drop a keyboard's place on the page.
  const stars = useRef(new Map<string, HTMLButtonElement>());
  const justToggled = useRef<{ id: string; star: boolean } | null>(null);
  useLayoutEffect(() => {
    const toggled = justToggled.current;
    if (toggled === null || starred.has(toggled.id) !== toggled.star) return;
    justToggled.current = null;
    stars.current.get(toggled.id)?.focus({ preventScroll: true });
  }, [starred]);

  const toggleStar = (id: string) => {
    justToggled.current = { id, star: !starred.has(id) };
    saveFavorites.mutate(starred.has(id) ? [...starred].filter((x) => x !== id) : [...starred, id]);
  };

  const launch = (report: ReportDescriptorDto, run: ReportRun) => {
    rememberRun(userId, report.id, run);
    setRunning(null);
    setRecent(recentReports(userId));
    navigate(`${routePath('reportView', { reportId: report.id })}${searchFromRun(run)}`);
  };

  // A report that asks nothing runs on the click: a dialog with no questions is a confirmation nobody asked for.
  const open = (report: ReportDescriptorDto) =>
    report.parameters.length === 0
      ? launch(report, { args: {}, preset: null })
      : setRunning(report);

  return (
    <div className="max-w-4xl">
      <PageHeader
        title={t('reports.title')}
        subtitle={catalog.isSuccess ? t('reports.subtitle', { count: reports.length, shown: reports.length }) : '\u00a0'}
        actions={
          <>
            {/* Reports that send themselves (docs/32 §6): scheduling one is exporting it on a timer. */}
            {can(P.Report.Export) && (
              <Button size="sm" onClick={() => navigate(routePath('reportSchedules'))}>
                {t('reports.schedules.title')}
              </Button>
            )}
            {/* Where a clinic's own reports are made (docs/32), beside the ones that came with it. */}
            {can(P.Report.Build) && (
              <Button size="sm" onClick={() => navigate(routePath('reportBuilder'))}>
                {t('reports.builder.title')}
              </Button>
            )}
          </>
        }
      />

      {catalog.isPending ? (
        <CatalogSkeleton />
      ) : catalog.isError ? (
        <ErrorState
          error={catalog.error}
          onRetry={() => void catalog.refetch()}
          retrying={catalog.isFetching}
        />
      ) : reports.length === 0 ? (
        <EmptyState title={t('reports.noneTitle')} body={t('reports.noneBody')} />
      ) : (
        <>
          <div className="mt-5 sm:w-72">
            <Input
              type="search"
              value={query}
              onChange={setQuery}
              aria-label={t('reports.search')}
              placeholder={t('reports.search')}
              prefix={<Icon name="search" size={16} />}
            />
          </div>
          {ranLately.length > 0 && !term ? (
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-graphite-600">
              <span>{t('reports.recent')}</span>
              {ranLately.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => open(report)}
                  className="text-pen-700 underline-offset-2 hover:text-pen-900 hover:underline pointer-coarse:py-2"
                >
                  {reportName(report)}
                </button>
              ))}
            </p>
          ) : null}

          {groups.length === 0 ? (
            <EmptyState title={t('reports.noMatches', { term })} />
          ) : (
            <div className="mt-6 space-y-7">
              {groups.map((group) => (
                <section key={group.key} aria-labelledby={`reports-${group.key}`}>
                  <h2
                    id={`reports-${group.key}`}
                    className="pb-2 text-base font-semibold text-ink"
                  >
                    {group.title}
                  </h2>
                  <ul className="divide-y divide-rule-subtle border-y border-rule">
                    {group.reports.map((report) => (
                      <ReportRow
                        key={report.id}
                        report={report}
                        starred={starred.has(report.id)}
                        onOpen={() => open(report)}
                        onStar={() => toggleStar(report.id)}
                        starRef={(node) => {
                          if (node) stars.current.set(report.id, node);
                          else stars.current.delete(report.id);
                        }}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      {running ? (
        <RunReportDialog
          report={running}
          initial={rememberedRun(userId, running.id)}
          onClose={() => setRunning(null)}
          onRun={(run) => launch(running, run)}
        />
      ) : null}
    </div>
  );
}

/** One report: its name, what it answers, and the star. The whole row opens it. */
function ReportRow({
  report,
  starred,
  onOpen,
  onStar,
  starRef,
}: {
  report: ReportDescriptorDto;
  starred: boolean;
  onOpen: () => void;
  onStar: () => void;
  starRef: (node: HTMLButtonElement | null) => void;
}) {
  const { t } = useTranslation();
  const name = reportName(report);
  return (
    <li className="group relative flex items-center gap-3 py-1.5">
      <div className="grid min-w-0 flex-1 gap-x-6 sm:grid-cols-[15rem_minmax(0,1fr)]">
        <button
          type="button"
          onClick={onOpen}
          className="text-start text-sm font-medium text-ink underline-offset-2 group-hover:text-pen-700 group-hover:underline after:absolute after:inset-0"
        >
          {name}
        </button>
        <span className="text-sm text-graphite-600">{reportDescription(report)}</span>
      </div>
      <IconButton
        ref={starRef}
        icon={starred ? 'starFilled' : 'star'}
        size="sm"
        label={starred ? t('reports.unstar', { name }) : t('reports.star', { name })}
        aria-pressed={starred}
        onClick={onStar}
        // Above the row's stretched button, or the star could never be clicked.
        className={`z-10 ${starred ? '[&_svg]:text-pen-600' : '[&_svg]:text-graphite-400'}`}
      />
    </li>
  );
}

function CatalogSkeleton() {
  return (
    <div className="mt-5" aria-hidden>
      <Skeleton className="h-9 w-full sm:w-72" />
      {[4, 5].map((rows) => (
        <div key={rows} className="mt-7">
          <Skeleton className="h-4 w-24" />
          <div className="mt-3 divide-y divide-rule-subtle border-y border-rule">
            {Array.from({ length: rows }, (_, index) => (
              <div key={index} className="flex gap-6 py-3.5">
                <Skeleton className="h-3.5 w-44" />
                <Skeleton className="hidden h-3.5 w-80 sm:block" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
