import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { ClearFilters, ChoiceFilter, compactParams, GridToolbar, idParam, LookupFilter, useSeededFilters } from '@/components/grid/filters';
import { ResourceListPage } from '@/components/grid/ResourceListPage';
import { Button } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Segmented';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useAppointmentGrid } from './useAppointmentGrid';

const FILTER_KEYS = ['when', 'doctorId', 'branchId', 'patientId'] as const;
/** The desk works on today; every other day is one press away. */
const DAY = { when: 'today' };
/** What is over reads from its end. */
const BACKWARDS = { column: 'startsAt', direction: 'desc' } as const;
const WHEN = ['today', 'tomorrow', 'week', 'upcoming', 'past'] as const;

/** A day some days after `day` (`yyyy-MM-dd`): a calendar date, so no clock is involved. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}

function rangeOf(when: string, today: string): { from?: string; to?: string } {
  switch (when) {
    case 'today':
      return { from: today, to: today };
    case 'tomorrow':
      return { from: addDays(today, 1), to: addDays(today, 1) };
    case 'week':
      return { from: today, to: addDays(today, 6) };
    case 'upcoming':
      return { from: today };
    case 'past':
      return { to: addDays(today, -1) };
    default:
      return {};
  }
}

/** `/appointments` (Appointment.View): the diary, and the front desk's way into a visit. */
export default function AppointmentListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const today = useFormat().today();
  const [filters, setFilter, clearFilters] = useSeededFilters(FILTER_KEYS, DAY);
  const params = useMemo(
    () =>
      compactParams({
        ...rangeOf(filters.when, today),
        doctorId: idParam(filters.doctorId),
        branchId: idParam(filters.branchId),
        patientId: idParam(filters.patientId),
      }),
    [filters, today],
  );
  const appointments = useAppointmentGrid({ withPatient: true });
  const days = WHEN.map((value) => ({ value: value as string, label: t(`appointments.days.${value}`) }));
  return (
    <>
      <ResourceListPage<{ id: number }>
        {...appointments.grid}
        i18nKey="appointments"
        additionalParams={params}
        {...(filters.when === 'past' ? { unsorted: BACKWARDS } : {})}
        toolbar={
          <GridToolbar label={t('common.filters')}>
            {/* The day is what the desk changes all morning: in sight where there is room for it. */}
            <div className="hidden me-1 md:block">
              <Segmented
                label={t('appointments.when')}
                options={[{ value: '', label: t('appointments.anyDay') }, ...days]}
                value={filters.when}
                onChange={(value) => setFilter('when', value)}
              />
            </div>
            <div className="md:hidden">
              <ChoiceFilter
                label={t('appointments.anyDay')}
                options={days}
                value={filters.when}
                onChange={(value) => setFilter('when', value)}
              />
            </div>
            <LookupFilter label={t('fields.doctor')} endpoint={API.DOCTORS.LOOKUP} value={filters.doctorId} onChange={(value) => setFilter('doctorId', value)} />
            <LookupFilter label={t('fields.branch')} endpoint={API.BRANCHES.LOOKUP} value={filters.branchId} onChange={(value) => setFilter('branchId', value)} />
            <LookupFilter label={t('fields.patient')} endpoint={API.PATIENTS.LOOKUP} value={filters.patientId} onChange={(value) => setFilter('patientId', value)} />
            {/* The day counts too: a quiet Tuesday must not look like an empty diary. */}
            <ClearFilters filtered={FILTER_KEYS.some((key) => filters[key] !== '')} onClear={clearFilters} />
          </GridToolbar>
        }
        actions={
          can(P.Appointment.Manage) ? (
            <Button size="sm" variant="primary" icon="plus" onClick={() => appointments.book({})}>
              {t('appointments.book')}
            </Button>
          ) : null
        }
      />
      {appointments.dialogs}
    </>
  );
}
