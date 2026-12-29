import { useMemo, useReducer, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { ColumnSearch } from '@medicore/data-grid';
import { API } from '@/api/endpoints';
import { codeColumn, dateTimeColumn, numberColumn, recordColumn, textColumn } from '@/components/grid/columns';
import { ClearFilters, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import type { VitalSetDto } from '@/types/api';
import { P } from '@/types/permissions';
import { pressure } from './readings';
import { RecordVitalsDialog } from './RecordVitalsDialog';

interface VitalsRow {
  id: number;
  patientId: number;
}

// Both halves of the blood pressure: its column writes them as one.
const REQUIRED_FIELDS = ['id', 'patientId', 'systolic', 'diastolic'];
const FILTER_KEYS = ['patientId'] as const;

/** The patient's own page, at their readings. */
const readingsPath = (row: VitalsRow) =>
  `${routePath('patientView', { id: row.patientId })}?tab=vitals`;

/** `/vitals` (Clinical.View): every set of readings, newest first; opening one opens the patient's. */
/**
 * "135/82", "135-82" and "135 82" ask for both figures, "135" and "135/" for the upper one, "/82" for the
 * lower. A single last digit is the beginning of a figure still being typed.
 */
export function pressureSearch(typed: string): ColumnSearch[] | null {
  const [systolic, diastolic] = typed.split(/\D+/);
  if (diastolic === undefined) return null;
  return [
    ...(systolic ? [{ col: 'systolic', type: 'equals' as const, value: systolic }] : []),
    ...(diastolic.length > 1 ? [{ col: 'diastolic', type: 'equals' as const, value: diastolic }] : []),
  ];
}

export default function VitalsListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [recording, setRecording] = useState(false);
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS);
  const params = useMemo(() => compactParams({ patientId: idParam(filters.patientId) }), [filters]);
  const columns = useMemo(
    () => [
      recordColumn<VitalsRow>('patientName', t('fields.patient'), 155, readingsPath),
      dateTimeColumn('measuredAt', t('vitals.measured'), 165),
      // Written as it is spoken, "135/82", on the screen, in a file and on paper: half a blood pressure is
      // none. It sorts by the systolic figure, and is found by that one or by both.
      numberColumn('systolic', `${t('vitals.bloodPressure')} (mmHg)`, 122, {
        cellRenderer: (value: unknown, row?: Pick<VitalSetDto, 'systolic' | 'diastolic'>) =>
          row ? pressure(row) : String(value ?? ''),
        exportText: (value: unknown, row?: Pick<VitalSetDto, 'systolic' | 'diastolic'>) =>
          row ? pressure(row) : String(value ?? ''),
        searchFilters: pressureSearch,
      }),
      numberColumn('pulse', `${t('vitals.readings.pulse')} (/min)`, 98),
      numberColumn('temperatureC', `${t('vitals.readings.temperatureC')} (°C)`, 106),
      numberColumn('respiratoryRate', `${t('vitals.readings.respiratoryRate')} (/min)`, 92),
      numberColumn('spo2', 'SpO₂ (%)', 80),
      numberColumn('weightKg', `${t('vitals.readings.weightKg')} (kg)`, 88),
      numberColumn('glucoseMgDl', `${t('vitals.readings.glucoseMgDl')} (mg/dL)`, 96),
      textColumn('recordedBy', t('vitals.recordedBy'), 102),
      codeColumn('patientCode', t('fields.recordNumber'), 115, { visible: false }),
      numberColumn('heightCm', `${t('vitals.readings.heightCm')} (cm)`, 100, { visible: false }),
      numberColumn('bmi', `${t('vitals.readings.bmi')} (kg/m²)`, 110, { visible: false }),
      numberColumn('diastolic', `${t('vitals.readings.diastolic')} (mmHg)`, 120, { visible: false }),
    ],
    [t],
  );
  return (
    <>
      <ResourceListPage<VitalsRow>
        gridId="vitals"
        apiUrl={API.VITALS.LIST}
        i18nKey="vitals"
        columns={columns}
        requiredFields={REQUIRED_FIELDS}
        additionalParams={params}
        refreshToken={refreshToken}
        exportFilename="vitals"
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <LookupFilter
              label={t('fields.patient')}
              endpoint={API.PATIENTS.LOOKUP}
              value={filters.patientId}
              onChange={(value) => setFilter('patientId', value)}
            />
            <ClearFilters filtered={(filters.patientId) !== ''} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          can(P.Clinical.Vitals) ? (
            <Button size="sm" variant="primary" icon="plus" onClick={() => setRecording(true)}>
              {t('vitals.record')}
            </Button>
          ) : null
        }
        onOpen={(row) => navigate(readingsPath(row))}
      />
      {recording ? (
        <RecordVitalsDialog patientId={null} onClose={() => setRecording(false)} onSaved={refresh} />
      ) : null}
    </>
  );
}
