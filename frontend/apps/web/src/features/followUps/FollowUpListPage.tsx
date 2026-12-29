import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { ClearFilters, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { useFollowUpGrid } from './useFollowUpGrid';

const FILTER_KEYS = ['doctorId', 'patientId'] as const;

/** `/follow-ups` (Clinical.View): who should come back, when, and the plan until then. */
export default function FollowUpListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS);
  const params = useMemo(
    () => compactParams({ doctorId: idParam(filters.doctorId), patientId: idParam(filters.patientId) }),
    [filters],
  );
  const followUps = useFollowUpGrid();
  return (
    <>
      <ResourceListPage<{ id: number }>
        {...followUps.grid}
        i18nKey="followUps"
        additionalParams={params}
        toolbar={
          <GridToolbar label={t('common.filters')}>
            <LookupFilter label={t('fields.doctor')} endpoint={API.DOCTORS.LOOKUP} value={filters.doctorId} onChange={(value) => setFilter('doctorId', value)} />
            <LookupFilter label={t('fields.patient')} endpoint={API.PATIENTS.LOOKUP} value={filters.patientId} onChange={(value) => setFilter('patientId', value)} />
            <ClearFilters filtered={FILTER_KEYS.some((key) => filters[key] !== '')} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          can(P.Clinical.FollowUp) ? (
            <Button size="sm" variant="primary" icon="plus" onClick={followUps.plan}>
              {t('followUps.plan')}
            </Button>
          ) : null
        }
      />
      {followUps.dialogs}
    </>
  );
}
