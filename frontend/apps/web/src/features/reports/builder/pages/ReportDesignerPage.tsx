import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { errorMessage, toApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { ConflictNotice, FormActions } from '@/components/form';
import { Button } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { FormSkeleton, Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/toast';
import { routePath } from '@/routes/access';
import { useTabTitle, useUnsavedChanges } from '@/tabs/hooks';
import { ErrorCode } from '@/types/envelope';
import { useFormat } from '@/utils/format';
import { ReportChartView } from '../../components/ReportChartView';
import { ReportFigures } from '../../components/ReportFigures';
import { builderApi } from '../api';
import { ColumnRow } from '../components/ColumnRow';
import { FilterRows } from '../components/FilterRows';
import { PreviewTable } from '../components/PreviewTable';
import {
  freeKey,
  orderOf,
  type BlueprintColumn,
  type ChartKind,
  type PreviewResult,
  type ReportBlueprint,
  type SaveCustomReportRequest,
} from '../types';

const EMPTY: ReportBlueprint = { source: '', columns: [], filters: [], sort: [], limit: null, chart: null };

/** The words for a column's first and last: a date is not "largest". */
const DIRECTIONS = {
  number: { desc: 'reports.builder.biggestFirst', asc: 'reports.builder.smallestFirst' },
  date: { desc: 'reports.builder.newestFirst', asc: 'reports.builder.oldestFirst' },
  text: { desc: 'reports.builder.zToA', asc: 'reports.builder.aToZ' },
} as const;

/**
 * `/reports/builder/:id`: building a report (docs/32 §4).
 *
 * The screen is the blueprint, in the order somebody thinks of it: what it reads, which columns,
 * which rows, in what order, and a picture. Beside it stands what the clinic would actually get.
 * Preview runs the thing on the screen without saving it, because the only way to know a report is
 * right is to look at its rows.
 */
export default function ReportDesignerPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { reportId } = useParams();
  const id = reportId === 'new' || reportId === undefined ? null : Number(reportId);

  const sources = useQuery({
    queryKey: queryKeys.reportBuilder.sources(),
    queryFn: ({ signal }) => builderApi.sources(signal),
    staleTime: 5 * 60_000,
  });

  const saved = useQuery({
    queryKey: queryKeys.reportBuilder.one(id ?? 0),
    queryFn: ({ signal }) => builderApi.get(id as number, signal),
    enabled: id !== null,
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [blueprint, setBlueprint] = useState<ReportBlueprint>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  /** The blueprint the preview was made from, to say when it no longer is this one. */
  const [previewOf, setPreviewOf] = useState('');
  /** What is on the server: anything else on the screen is not saved. */
  const [kept, setKept] = useState(() => written('', '', true, EMPTY));
  /** Which version of it that is: saving over a newer one is refused. */
  const [version, setVersion] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // The saved report, once, into the form it is edited in.
  if (id !== null && saved.data !== undefined && !loaded) {
    setName(saved.data.name);
    setDescription(saved.data.description ?? '');
    setIsActive(saved.data.isActive);
    setBlueprint(saved.data.blueprint);
    setKept(
      written(
        saved.data.name,
        saved.data.description ?? '',
        saved.data.isActive,
        saved.data.blueprint,
      ),
    );
    setVersion(saved.data.rowVersion);
    setLoaded(true);
  }

  useTabTitle(
    id === null
      ? t('reports.builder.newTitle')
      : saved.data && t('tabs.editing', { name: saved.data.name }),
  );
  const unsaved = written(name, description, isActive, blueprint) !== kept;
  useUnsavedChanges(unsaved);

  const source = useMemo(
    () => sources.data?.find((one) => one.id === blueprint.source) ?? null,
    [sources.data, blueprint.source],
  );
  const fields = useMemo(() => new Map(source?.fields.map((field) => [field.key, field]) ?? []), [source]);
  const grouped = blueprint.columns.some((column) => column.group === true);
  const fieldOf = (column: BlueprintColumn | undefined) => fields.get(column?.field ?? '') ?? null;
  const nameOf = (column: BlueprintColumn): string =>
    column.label ?? fieldOf(column)?.label ?? column.key;

  const change = (patch: Partial<ReportBlueprint>) => setBlueprint((current) => ({ ...current, ...patch }));

  const addField = (key: string) => {
    const field = fields.get(key);
    if (field === undefined) return;
    change({
      columns: [
        ...blueprint.columns,
        {
          key: freeKey(blueprint, key),
          field: key,
          group: false,
          total: field.summable,
          aggregate: grouped ? (field.summable ? 'sum' : 'count') : null,
        },
      ],
    });
  };

  const addFormula = () =>
    change({
      columns: [
        ...blueprint.columns,
        {
          key: freeKey(blueprint, 'workedOut'),
          formula: '',
          label: t('reports.builder.workedOut'),
          type: 'money',
          aggregate: grouped ? 'sum' : null,
          total: true,
        },
      ],
    });

  /**
   * One column changed, and when that was the first column to be grouped by (or the last to stop),
   * every other column with it. Grouping is the one change that alters what the rest of the report
   * means: a column that was simply shown now has to say how it survives being collapsed, and the
   * honest default is the one its own kind suggests. The server refuses a blueprint that does not
   * say; filling it in here is the difference between a tick and a form to fill in again.
   */
  const setColumn = (index: number, column: BlueprintColumn) => {
    const columns = blueprint.columns.map((one, at) => (at === index ? column : one));
    const nowGrouped = columns.some((one) => one.group === true);
    change({
      columns:
        nowGrouped === grouped
          ? columns
          : columns.map((one) =>
              one.group === true
                ? { ...one, aggregate: null }
                : {
                    ...one,
                    aggregate: nowGrouped
                      ? (one.aggregate ??
                        (one.formula != null || fields.get(one.field ?? '')?.isNumber === true ? 'sum' : 'count'))
                      : null,
                  },
            ),
    });
  };

  const moveColumn = (index: number, by: -1 | 1) => {
    const columns = [...blueprint.columns];
    const [moved] = columns.splice(index, 1);
    if (moved !== undefined) columns.splice(index + by, 0, moved);
    change({ columns });
  };

  /** A sort or a chart naming a column that has since gone is not something to save. */
  const tidied = (): ReportBlueprint => {
    const keys = new Set(blueprint.columns.map((column) => column.key));
    const chart = blueprint.chart;
    return {
      ...blueprint,
      sort: blueprint.sort.filter((sort) => keys.has(sort.key)),
      chart:
        chart != null && keys.has(chart.label) && chart.values.some((value) => keys.has(value))
          ? { ...chart, values: chart.values.filter((value) => keys.has(value)) }
          : null,
    };
  };

  const run = useMutation({
    mutationFn: (asked: ReportBlueprint) => builderApi.preview({ blueprint: asked }),
    onSuccess: (result, asked) => {
      setPreview(result);
      setPreviewOf(JSON.stringify(asked));
    },
  });

  const save = useMutation({
    mutationFn: ({ body }: { body: SaveCustomReportRequest; screen: string }) =>
      id === null ? builderApi.create(body) : builderApi.update(id, body),
    onMutate: () => setConflict(false),
    onSuccess: async (report, { screen }) => {
      setKept(screen);
      setVersion(report.rowVersion);
      await queryClient.invalidateQueries({ queryKey: queryKeys.reportBuilder.all });
      await queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
      toast.success(t('reports.builder.saved'));
      if (id === null) navigate(`/reports/builder/${report.id}`, { replace: true });
    },
    onError: (error) => {
      if (toApiError(error).code === ErrorCode.ConcurrencyConflict) setConflict(true);
      else toast.error(errorMessage(error));
    },
  });

  /** With the screen as it was when Save was pressed: what is typed after that is not saved yet. */
  const saveNow = () =>
    save.mutate({
      body: {
        name,
        description: description === '' ? null : description,
        blueprint: tidied(),
        isActive,
        rowVersion: version,
      },
      screen: written(name, description, isActive, blueprint),
    });

  /** Somebody else's version into the form, in place of what was typed. */
  const loadLatest = async () => {
    const latest = await saved.refetch();
    if (latest.isError) {
      toast.error(errorMessage(latest.error));
      return;
    }
    setConflict(false);
    setLoaded(false);
  };

  const parent = { to: routePath('reportBuilder'), label: t('reports.builder.title') };
  const title = t(id === null ? 'reports.builder.newTitle' : 'reports.builder.editTitle');
  // Only what was never read: a later read that fails must not take the work off the screen.
  const failed = sources.isLoadingError ? sources : saved.isLoadingError ? saved : null;
  if (failed !== null) {
    return (
      <>
        <PageHeader parent={parent} title={title} />
        <ErrorState
          error={failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      </>
    );
  }
  if (sources.isLoading || (id !== null && saved.isLoading)) {
    return (
      <div className="space-y-6">
        <PageHeader parent={parent} title={title} />
        <FormSkeleton rows={4} />
      </div>
    );
  }

  const chart = blueprint.chart ?? null;
  const columnOptions = blueprint.columns.map((column) => ({ value: column.key, label: nameOf(column) }));
  const measurable = blueprint.columns
    .filter((column) => column.group !== true)
    .map((column) => ({ value: column.key, label: nameOf(column) }));
  /** What a chart most likely measures: a number of the source's own, else something counted. */
  const measured =
    blueprint.columns.find(
      (column) => !column.group && (column.formula != null || fieldOf(column)?.isNumber === true),
    ) ??
    blueprint.columns.find(
      (column) => !column.group && orderOf(column, fieldOf(column)) === 'number',
    );

  /** Its columns are chosen with it: one left empty would be a chart that is never drawn. */
  const chooseChart = (kind: ChartKind | 'none') =>
    change({
      chart:
        kind === 'none'
          ? null
          : {
              kind,
              label:
                chart?.label ??
                (blueprint.columns.find((column) => column.group) ?? blueprint.columns[0])?.key ??
                '',
              values: chart?.values ?? (measured ? [measured.key] : []),
            },
    });

  const sort = blueprint.sort[0];
  const sorted = blueprint.columns.find((column) => column.key === sort?.key);
  const directions = DIRECTIONS[orderOf(sorted, fieldOf(sorted))];

  const noName = name.trim() === '';
  const noColumns = blueprint.columns.length === 0;
  const missing =
    noName && noColumns
      ? t('reports.builder.missingBoth')
      : noName
        ? t('reports.builder.missingName')
        : noColumns
          ? t('reports.builder.missingColumns')
          : null;

  const from = preview?.arguments.from;
  const to = preview?.arguments.to;

  return (
    <div className="space-y-6">
      <PageHeader
        parent={parent}
        title={title}
        subtitle={
          saved.data ? (
            <span className="text-base font-medium text-ink">{saved.data.name}</span>
          ) : undefined
        }
      />

      {conflict ? (
        <div className="max-w-4xl">
          <ConflictNotice onLoad={() => void loadLatest()} />
        </div>
      ) : null}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[30.5rem_minmax(0,1fr)]">
        <div className="min-w-0 xl:max-w-2xl xl:border-e xl:border-rule xl:pe-10">
          <Section title={t('reports.builder.details')}>
            <div className="space-y-4">
              <Field label={t('reports.builder.name')} required>
                <Input value={name} onChange={setName} />
              </Field>
              <Field
                label={t('reports.builder.reads')}
                required
                hint={source?.description ?? t('reports.builder.pickSourceHint')}
              >
                <Select
                  value={blueprint.source}
                  onChange={(value) => setBlueprint({ ...EMPTY, source: value })}
                  options={(sources.data ?? []).map((one) => ({ value: one.id, label: one.name }))}
                />
              </Field>
              <Field label={t('reports.builder.description')}>
                <Input value={description} onChange={setDescription} />
              </Field>
              <Checkbox
                label={t('reports.builder.inUse')}
                hint={t('reports.builder.inUseHint')}
                checked={isActive}
                onChange={setIsActive}
              />
            </div>
          </Section>

          {source === null ? null : (
            <>
              <Section
                title={t('reports.builder.columns')}
                hint={grouped ? t('reports.builder.groupedHint') : t('reports.builder.columnsHint')}
              >
                {noColumns ? null : (
                  <ul className="mb-4 divide-y divide-rule-subtle border-y border-rule">
                    {blueprint.columns.map((column, index) => (
                      <ColumnRow
                        key={column.key}
                        column={column}
                        field={fieldOf(column)}
                        numbers={source.fields.filter((field) => field.isNumber)}
                        grouped={grouped}
                        first={index === 0}
                        last={index === blueprint.columns.length - 1}
                        onChange={(next) => setColumn(index, next)}
                        onMove={(by) => moveColumn(index, by)}
                        onRemove={() =>
                          change({ columns: blueprint.columns.filter((_, at) => at !== index) })
                        }
                      />
                    ))}
                  </ul>
                )}
                <h3 className="text-sm font-medium text-graphite-800">
                  {t('reports.builder.fields')}
                </h3>
                <ul
                  aria-label={t('reports.builder.fields')}
                  className="mt-1 grid grid-cols-2 gap-x-6 sm:grid-cols-3 xl:grid-cols-2"
                >
                  {source.fields.map((field) => (
                    <li key={field.key}>
                      <AddButton onClick={() => addField(field.key)}>{field.label}</AddButton>
                    </li>
                  ))}
                  <li>
                    <AddButton onClick={addFormula}>{t('reports.builder.addFormula')}</AddButton>
                  </li>
                </ul>
              </Section>

              <FilterRows source={source} filters={blueprint.filters} onChange={change} />

              {noColumns ? null : (
                <>
                  <Section title={t('reports.builder.order')}>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-4">
                      <Field label={t('reports.builder.sortBy')}>
                        <Select
                          value={sort?.key ?? ''}
                          clearable
                          onChange={(value) =>
                            change({
                              sort:
                                value === ''
                                  ? []
                                  : [{ key: value, descending: sort?.descending ?? true }],
                            })
                          }
                          options={columnOptions}
                        />
                      </Field>
                      {sort === undefined ? (
                        <span />
                      ) : (
                        <Field label={t('reports.builder.direction')}>
                          <Select
                            searchable={false}
                            value={sort.descending ? 'desc' : 'asc'}
                            onChange={(value) =>
                              change({ sort: [{ key: sort.key, descending: value === 'desc' }] })
                            }
                            options={[
                              { value: 'desc', label: t(directions.desc) },
                              { value: 'asc', label: t(directions.asc) },
                            ]}
                          />
                        </Field>
                      )}
                      <Field label={t('reports.builder.limit')} hint={t('reports.builder.limitHint')}>
                        <Input
                          type="number"
                          value={blueprint.limit?.toString() ?? ''}
                          onChange={(value) => change({ limit: value === '' ? null : Number(value) })}
                        />
                      </Field>
                    </div>
                  </Section>

                  <Section title={t('reports.builder.chart')} hint={t('reports.builder.chartHint')}>
                    <Segmented
                      label={t('reports.builder.chartKind')}
                      value={chart?.kind ?? 'none'}
                      onChange={chooseChart}
                      options={(['none', 'columns', 'bars'] as const).map((kind) => ({
                        value: kind,
                        label: t(`reports.builder.charts.${kind}`),
                      }))}
                    />
                    {chart === null ? null : (
                      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
                        <Field label={t('reports.builder.chartLabel')}>
                          <Select
                            value={chart.label}
                            onChange={(value) => change({ chart: { ...chart, label: value } })}
                            options={columnOptions}
                          />
                        </Field>
                        <Field label={t('reports.builder.chartValue')}>
                          <Select
                            value={chart.values[0] ?? ''}
                            onChange={(value) =>
                              change({ chart: { ...chart, values: value === '' ? [] : [value] } })
                            }
                            options={measurable}
                          />
                        </Field>
                      </div>
                    )}
                  </Section>
                </>
              )}
            </>
          )}

          <FormActions
            state={save.isPending ? 'saving' : unsaved ? 'unsaved' : id === null ? null : 'saved'}
            note={missing}
          >
            <Button
              data-save
              variant="primary"
              busy={save.isPending}
              disabled={missing !== null || (id !== null && !unsaved)}
              onClick={saveNow}
            >
              {t('common.save')}
            </Button>
          </FormActions>
        </div>

        {/* On a wide screen what the report shows stays beside what is being changed. */}
        <section
          aria-labelledby="report-preview"
          className="min-w-0 border-t border-rule pt-6 xl:sticky xl:top-0 xl:max-h-[calc(100dvh-4rem)] xl:self-start xl:overflow-y-auto xl:border-t-0 xl:pt-0"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div>
              <h2 id="report-preview" className="text-md font-semibold text-ink">
                {t('reports.builder.preview')}
              </h2>
              {preview === null ? null : (
                <p className="mt-0.5 text-sm text-graphite-500">
                  {t('reports.builder.previewRows', { count: preview.totalRows })}
                  {from && to ? ` · ${format.date(from)} – ${format.date(to)}` : ''}
                </p>
              )}
            </div>
            <Button
              size="sm"
              busy={run.isPending}
              disabled={source === null}
              onClick={() => run.mutate(tidied())}
            >
              {t('reports.builder.runPreview')}
            </Button>
          </div>

          {run.isError ? (
            <Notice tone="strike" live="alert" title={t('reports.builder.previewFailed')}>
              {errorMessage(run.error)}
            </Notice>
          ) : preview === null ? (
            run.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <p className="max-w-md text-sm text-graphite-600">
                {noColumns ? t('reports.builder.previewNothing') : t('reports.builder.previewReady')}
              </p>
            )
          ) : (
            <div className={`space-y-6 transition-opacity ${run.isPending ? 'opacity-60' : ''}`}>
              {previewOf === JSON.stringify(tidied()) ? null : (
                <p className="text-sm text-graphite-600">{t('reports.builder.previewStale')}</p>
              )}
              {preview.rows.length > 0 ? <ReportFigures figures={preview.summary} /> : null}
              <ReportChartView result={preview} as="h3" />
              <PreviewTable result={preview} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** The screen as it would be saved, to compare with what was. */
function written(name: string, description: string, isActive: boolean, blueprint: ReportBlueprint): string {
  return JSON.stringify([name, description, isActive, blueprint]);
}

/** One field of the source, waiting to become a column. */
function AddButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-8 w-full items-center text-start text-sm text-pen-700 underline-offset-2 hover:text-pen-900 hover:underline pointer-coarse:min-h-10"
    >
      {children}
    </button>
  );
}
