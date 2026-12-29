import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import {
  ClearFilters,
  ChoiceFilter,
  compactParams,
  GridToolbar,
  idParam,
  LookupFilter,
  useSeededFilters,
} from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { useReportCatalog } from '@/features/reports/api';
import { reportName } from '@/features/reports/cells';
import { isRangePreset, presetRange, RANGE_PRESETS } from '@/features/reports/dates';
import { PageSpinner } from '@/layouts/FullPageStatus';
import { useFormat } from '@/utils/format';
import { useAuditFacets } from '../api';
import { auditColumns } from '../columns';
import { AuditEntryDialog } from '../components/AuditEntryDialog';
import { auditWords, wordFor } from '../labels';
import type { AuditLogListRow } from '../types';

const REQUIRED_FIELDS = ['id', 'timestamp', 'action', 'entityName'];
const DOUBLE_CLICK_MS = 400;
const FILTER_KEYS = ['period', 'userId', 'module', 'action'] as const;

/** The stored values that occur, offered in words and in the words' order. */
function choicesOf(values: string[] | undefined, words: Record<string, string>) {
  return (values ?? [])
    .map((value) => ({ value, label: wordFor(words, value) }))
    .toSorted((a, b) => a.label.localeCompare(b.label));
}

/** A user who has left still has their history. */
const INCLUDE_INACTIVE = { includeInactive: true };

/**
 * `/audit-logs` (AuditLog.View) — every change to the records and every business event,
 * newest first (docs/16 §4), in the words of the menu: who, when and what; what happened opens
 * the entry, which shows the record before and after. The log is written in the same transaction as the change and never edited.
 */
export default function AuditLogPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const facets = useAuditFacets();
  const words = useMemo(() => auditWords(t), [t]);
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS);
  const [opened, setOpened] = useState<{ id: number; at: number } | null>(null);
  // One click opens an entry, and so does the double-click people are used to: its second click
  // lands on the dialog's scrim, and must not close what the first one opened.
  const open = useCallback((id: number) => setOpened({ id, at: Date.now() }), []);
  const close = () => {
    if (opened && Date.now() - opened.at > DOUBLE_CLICK_MS) setOpened(null);
  };
  const catalog = useReportCatalog();
  const reports = useMemo(
    () =>
      Object.fromEntries(
        (catalog.data?.reports ?? []).map((report) => [report.id, reportName(report)]),
      ),
    [catalog.data],
  );
  const columns = useMemo(() => auditColumns(t, words, open, reports), [t, words, open, reports]);
  const today = format.today();

  const periodOptions = useMemo(
    () => RANGE_PRESETS.map((period) => ({ value: period, label: t(`reports.presets.${period}`) })),
    [t],
  );
  const moduleOptions = useMemo(
    () => choicesOf(facets.data?.modules, words.modules),
    [facets.data, words],
  );
  const actionOptions = useMemo(
    () => choicesOf(facets.data?.actions, words.actions),
    [facets.data, words],
  );
  const params = useMemo(
    () =>
      compactParams({
        ...(isRangePreset(filters.period) ? presetRange(filters.period, today) : {}),
        userId: idParam(filters.userId),
        module: filters.module || undefined,
        action: filters.action || undefined,
      }),
    [filters, today],
  );

  // The table keeps the columns it is drawn with, so the reports' names are read first. Without them
  // (they could not be read) the log shows its codes.
  if (catalog.isLoading) return <PageSpinner />;

  return (
    <>
      <ResourceListPage<AuditLogListRow>
        gridId="audit-logs"
        apiUrl={API.AUDIT_LOGS.LIST}
        i18nKey="audit"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        additionalParams={params}
        exportFilename="audit-log"
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <ChoiceFilter
              label={t('audit.filters.period')}
              options={periodOptions}
              value={filters.period}
              onChange={(value) => setFilter('period', value)}
            />
            <LookupFilter
              label={t('audit.filters.user')}
              endpoint={API.USERS.LOOKUP}
              value={filters.userId}
              onChange={(value) => setFilter('userId', value)}
              params={INCLUDE_INACTIVE}
            />
            <ChoiceFilter
              label={t('audit.filters.module')}
              options={moduleOptions}
              value={filters.module}
              onChange={(value) => setFilter('module', value)}
            />
            <ChoiceFilter
              label={t('audit.filters.action')}
              options={actionOptions}
              value={filters.action}
              onChange={(value) => setFilter('action', value)}
            />
            <ClearFilters filtered={Object.keys(params).length > 0} onClear={clearFilters} />
          </GridToolbar>
        }
        onOpen={(row) => open(row.id)}
      />
      {opened ? <AuditEntryDialog id={opened.id} onClose={close} /> : null}
    </>
  );
}
