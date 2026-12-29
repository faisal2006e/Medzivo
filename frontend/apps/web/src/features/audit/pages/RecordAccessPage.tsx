import { useMemo } from 'react';
import type { Column } from '@medicore/data-grid';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import {
  codeColumn,
  dateTimeColumn,
  labelColumn,
  recordColumn,
  textColumn,
} from '@/components/grid/columns';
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
import { StatusDot } from '@/components/ui/Badge';
import { choices, labels } from '@/features/clinical/options';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import { P } from '@/types/permissions';
import { storedName } from '../labels';

const ACTIONS = [
  'viewed',
  'printed',
  'downloaded',
  'exported',
  'emergency',
  'portalViewed',
] as const;
/** Read by the patient's link and the reason, even when their columns are hidden. */
const REQUIRED = ['id', 'patientId', 'action'];
const KEYS = ['patientId', 'action'] as const;

interface AccessRow {
  id: number;
  patientId: number;
  action: string;
}

function accessColumns(t: TFunction, mayOpen: boolean): Column[] {
  const parts: Record<string, string> = t('recordAccesses.resources', { returnObjects: true });
  return [
    dateTimeColumn('at', t('recordAccesses.at')),
    textColumn('userName', t('recordAccesses.who'), 130),
    labelColumn(
      'action',
      t('recordAccesses.action'),
      labels('recordAccesses.actions', ACTIONS),
      165,
    ),
    mayOpen
      ? recordColumn<AccessRow>('patientName', t('fields.patient'), 180, (row) =>
          routePath('patientView', { id: row.patientId }),
        )
      : textColumn('patientName', t('fields.patient'), 180),
    codeColumn('patientCode', t('fields.recordNumber'), 120),
    labelColumn('resource', t('recordAccesses.resource'), parts, 150, {
      searchValueTransformer: storedName(parts),
    }),
    // The reason somebody gave to open a record in an emergency is what this list is read for.
    textColumn('reason', t('fields.reason'), 210, {
      cellRenderer: (value: unknown, row?: AccessRow) =>
        value == null || value === '' ? (
          ''
        ) : (
          <span>
            {row?.action === 'emergency' ? (
              <span className="me-2">
                <StatusDot tone="flag">{null}</StatusDot>
              </span>
            ) : null}
            {String(value)}
          </span>
        ),
    }),
    textColumn('ipAddress', t('recordAccesses.address'), 130, { visible: false }),
  ];
}

/** `/audit/record-access` (AuditLog.View): who opened, printed or downloaded whose record (spec §15). */
export default function RecordAccessPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const mayOpen = can(P.Patient.View);
  const [filters, setFilter, clear] = useSeededFilters(KEYS);
  const params = useMemo(
    () =>
      compactParams({
        patientId: idParam(filters.patientId),
        action: filters.action || undefined,
      }),
    [filters],
  );
  const columns = useMemo(() => accessColumns(t, mayOpen), [t, mayOpen]);
  const options = useMemo(() => choices('recordAccesses.actions', ACTIONS), []);
  return (
    <ResourceListPage
      gridId="record-accesses"
      apiUrl={API.RECORD_ACCESSES}
      i18nKey="recordAccesses"
      columns={columns}
      requiredFields={REQUIRED}
      additionalParams={params}
      exportFilename="record-access"
      toolbar={
        <GridToolbar label={t('common.filters')}>
          <LookupFilter
            label={t('fields.patient')}
            endpoint={API.PATIENTS.LOOKUP}
            value={filters.patientId}
            onChange={(value) => setFilter('patientId', value)}
          />
          <ChoiceFilter
            label={t('recordAccesses.action')}
            options={options}
            value={filters.action}
            onChange={(value) => setFilter('action', value)}
          />
          <ClearFilters filtered={Object.keys(params).length > 0} onClear={clear} />
        </GridToolbar>
      }
    />
  );
}
