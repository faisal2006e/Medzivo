import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, Section } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useChange } from '@/features/clinical/change';
import { TrendChart } from '@/features/clinical/TrendChart';
import { useVitals } from '@/features/patients/api';
import { Can } from '@/features/auth/Can';
import { useAuth } from '@/hooks/useAuth';
import type { VitalSetDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { figure, pressure, UNITS } from './readings';
import { RecordVitalsDialog } from './RecordVitalsDialog';

/** Every reading but blood pressure, which leads; the short names are the ones on a nurse's chart. */
const COLUMNS = [
  'pulse',
  'temperatureC',
  'respiratoryRate',
  'spo2',
  'glucoseMgDl',
  'weightKg',
  'heightCm',
  'bmi',
  'painScore',
] as const;
/** Height and pain are read as they stand; their movement says nothing. */
const TRENDS = ['pulse', 'temperatureC', 'respiratoryRate', 'spo2', 'weightKg', 'bmi', 'glucoseMgDl'] as const;

/** A patient's readings: every set as it was taken, newest first, then how each has moved. */
export function VitalsPanel({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const query = useVitals(patientId);
  const change = useChange();
  const [recording, setRecording] = useState(false);
  const [voiding, setVoiding] = useState<VitalSetDto | null>(null);

  const good = useMemo(() => (query.data ?? []).filter((set) => !set.voidedAt), [query.data]);
  const pointsOf = (reading: (typeof TRENDS)[number] | 'systolic' | 'diastolic') =>
    good.flatMap((set) =>
      set[reading] === null ? [] : [{ at: set.measuredAt, value: Number(set[reading]) }],
    );

  if (query.isPending) return <Skeleton className="h-64" />;
  if (query.isError)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />;

  const mayVoid = can(P.Clinical.Vitals);
  // A column nobody filled in is not drawn: a clinic that never weighs has no weights to look past.
  const columns = COLUMNS.filter((reading) => query.data.some((set) => set[reading] !== null));
  const trends = TRENDS.filter((reading) => pointsOf(reading).length > 1);
  const pressures = pointsOf('systolic').length > 1;
  return (
    <div className="space-y-8">
      <Card className="overflow-hidden">
        <CardHeader
          title={t('vitals.title')}
          divided={query.data.length > 0}
          actions={
            <Can permission={P.Clinical.Vitals}>
              {/* Whoever may start a consultation or book has that as the page's one button. */}
              <Button
                size="sm"
                variant={can([P.Encounter.Write, P.Appointment.Manage]) ? 'secondary' : 'primary'}
                icon="plus"
                onClick={() => setRecording(true)}
              >
                {t('vitals.record')}
              </Button>
            </Can>
          }
        />
        {query.data.length === 0 ? (
          <EmptyState title={t('vitals.emptyTitle')} body={t('vitals.emptyBody')} />
        ) : (
          <Table label={t('vitals.title')} minWidth="min-w-[52rem]">
            <thead>
              <tr>
                <Th>{t('vitals.measured')}</Th>
                <Measure name={t('vitals.bloodPressure')} unit={UNITS.systolic} />
                {columns.map((reading) => (
                  <Measure
                    key={reading}
                    name={reading === 'spo2' ? 'SpO₂' : t(`vitals.readings.${reading}`)}
                    unit={UNITS[reading]}
                  />
                ))}
                <Th>{t('vitals.recordedBy')}</Th>
                {mayVoid ? <Th aria-label={t('vitals.void')} className="sticky end-0" /> : null}
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {query.data.map((set) => {
                const wrong = Boolean(set.voidedAt);
                // Crossed out, and still dark enough to read: a wrong set is kept to be looked at.
                const value = wrong ? 'text-graphite-600 line-through' : '';
                // Why it is not to be used stands under the whole row, so its own rule moves below that.
                const joined = wrong ? 'border-b-0 pb-0.5' : '';
                return (
                  <Fragment key={set.id}>
                    <tr>
                      <Td className={`whitespace-nowrap ${joined}`}>
                        <span className={wrong ? 'text-graphite-600' : ''}>{format.dateTime(set.measuredAt)}</span>
                        {/* What was noted with a set stands in the row, not in a tooltip. */}
                        {set.notes ? (
                          <p className="max-w-64 text-xs whitespace-normal text-graphite-500">{set.notes}</p>
                        ) : null}
                      </Td>
                      <Td end className={`font-medium ${value} ${joined}`}>
                        {pressure(set)}
                      </Td>
                      {columns.map((reading) => (
                        <Td key={reading} end className={`${value} ${joined}`}>
                          {figure(set[reading])}
                        </Td>
                      ))}
                      <Td className={`text-graphite-600 ${joined}`}>{set.recordedBy}</Td>
                      {mayVoid ? (
                        <Td actions className={`sticky end-0 bg-surface ${joined}`}>
                          {wrong ? null : (
                            <ActionMenu
                              label={t('patients.more', { name: format.dateTime(set.measuredAt) })}
                              items={[{ key: 'void', label: t('vitals.void'), danger: true, onSelect: () => setVoiding(set) }]}
                            />
                          )}
                        </Td>
                      ) : null}
                    </tr>
                    {wrong ? (
                      <tr>
                        <Td colSpan={columns.length + 3 + (mayVoid ? 1 : 0)} className="pt-0 text-xs text-strike-700">
                          {/* On a phone the table scrolls sideways and the reason stays in sight. */}
                          <span className="max-sm:sticky max-sm:start-5 max-sm:block max-sm:max-w-72">
                            {t('vitals.wrong', { reason: set.voidReason ?? '' })}
                          </span>
                        </Td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {pressures || trends.length > 0 ? (
        <Section title={t('vitals.trends')}>
          <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
            {pressures ? (
              <TrendChart
                title={t('vitals.bloodPressure')}
                unit={UNITS.systolic}
                series={[
                  { label: t('vitals.readings.systolic'), tone: 'pen', points: pointsOf('systolic') },
                  { label: t('vitals.readings.diastolic'), tone: 'graphite', points: pointsOf('diastolic') },
                ]}
              />
            ) : null}
            {trends.map((reading) => {
              const title = t(`vitals.readings.${reading}`);
              return (
                <TrendChart
                  key={reading}
                  title={title}
                  unit={UNITS[reading]}
                  series={[{ label: title, tone: 'pen', points: pointsOf(reading) }]}
                />
              );
            })}
          </div>
        </Section>
      ) : null}
      {recording ? (
        <RecordVitalsDialog patientId={patientId} onClose={() => setRecording(false)} />
      ) : null}
      {voiding ? (
        <ReasonDialog
          title={t('vitals.voidTitle')}
          description={t('vitals.voidBody')}
          label={t('fields.reason')}
          confirmLabel={t('vitals.void')}
          destructive
          pending={change.busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setVoiding(null)}
          onConfirm={(reason) =>
            void change
              .run(() => apiPost(API.VITALS.VOID(voiding.id), { reason }), t('vitals.voided'))
              .then((done) => (done === undefined ? undefined : setVoiding(null)))
          }
        />
      ) : null}
    </div>
  );
}

/** The unit stands under the name, once, so ten figures fit side by side and are read without it. */
function Measure({ name, unit }: { name: string; unit: string }) {
  return (
    <Th end className="py-1.5">
      {name}
      <span className="block font-normal text-graphite-500">{unit}</span>
    </Th>
  );
}
