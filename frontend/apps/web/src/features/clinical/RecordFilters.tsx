import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { ClearFilters, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';

const KEYS = ['patientId', 'doctorId', 'branchId'] as const;

/** Whose, by whom and where: the filters the visits, prescriptions and lab lists share. */
export function useRecordFilters(): { params: Record<string, unknown>; toolbar: ReactNode } {
  const { t } = useTranslation();
  const [filters, setFilter, clear] = useSeededFilters(KEYS);
  const params = useMemo(
    () => compactParams(Object.fromEntries(KEYS.map((key) => [key, idParam(filters[key])]))),
    [filters],
  );
  return {
    params,
    toolbar: (
      <GridToolbar label={t('common.filters')}>
        <LookupFilter label={t('fields.patient')} endpoint={API.PATIENTS.LOOKUP} value={filters.patientId} onChange={(value) => setFilter('patientId', value)} />
        <LookupFilter label={t('fields.doctor')} endpoint={API.DOCTORS.LOOKUP} value={filters.doctorId} onChange={(value) => setFilter('doctorId', value)} />
        <LookupFilter label={t('fields.branch')} endpoint={API.BRANCHES.LOOKUP} value={filters.branchId} onChange={(value) => setFilter('branchId', value)} />
        <ClearFilters filtered={KEYS.some((key) => filters[key] !== '')} onClear={clear} />
      </GridToolbar>
    ),
  };
}
