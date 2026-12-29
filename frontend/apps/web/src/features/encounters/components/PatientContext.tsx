import { useState, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Can } from '@/features/auth/Can';
import { NotRead } from '@/features/clinical/NotRead';
import { useBackground, useVitals } from '@/features/patients/api';
import { ReadingsList } from '@/features/vitals/ReadingsList';
import { RecordVitalsDialog } from '@/features/vitals/RecordVitalsDialog';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';

/** What a doctor wants in sight while writing: readings, conditions, medicines (allergies are in the header). */
export function PatientContext({ patientId, encounterId, open }: { patientId: number; encounterId: number; open: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const background = useBackground(patientId);
  const vitals = useVitals(patientId);
  const [recording, setRecording] = useState(false);
  const latest = vitals.data?.find((set) => !set.voidedAt);
  const conditions = background.data?.conditions.filter((condition) => !condition.resolvedOn) ?? [];
  const medicines = background.data?.medicines ?? [];
  return (
    <>
      <Part
        title={t('vitals.title')}
        actions={
          open ? (
            <Can permission={P.Clinical.Vitals}>
              <Button size="sm" onClick={() => setRecording(true)}>
                {t('vitals.record')}
              </Button>
            </Can>
          ) : null
        }
        query={vitals}
        empty={latest ? null : t('vitals.empty')}
      >
        {latest ? (
          <>
            {/* When, before the figures: while the visit is written, an old blood pressure must not be read as today's. */}
            {!open || format.date(latest.measuredAt) === format.date(new Date().toISOString()) ? (
              <p className="mb-1.5 text-xs text-graphite-500">{format.dateTime(latest.measuredAt)}</p>
            ) : (
              <p className="mb-1.5 text-xs font-medium text-flag-800">
                {t('vitals.earlier', { when: format.dateTime(latest.measuredAt) })}
              </p>
            )}
            <ReadingsList set={latest} />
          </>
        ) : null}
      </Part>
      <Part
        title={t('conditions.title')}
        query={background}
        empty={conditions.length > 0 ? null : t('conditions.none')}
      >
        <ul className="space-y-1 text-sm text-ink">
          {conditions.map((condition) => (
            <li key={condition.id}>
              {condition.name}
              {condition.onsetOn ? <span className="text-graphite-500"> {t('conditions.since', { date: format.date(condition.onsetOn) })}</span> : null}
            </li>
          ))}
        </ul>
      </Part>
      <Part
        title={t('background.medicines')}
        query={background}
        empty={medicines.length > 0 ? null : t('background.noMedicines')}
      >
        <ul className="space-y-2 text-sm text-ink">
          {medicines.map((medicine, index) => (
            // The list is read-only and has no ids: a medicine may be on it twice.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={index}>
              {medicine.name}
              <span className="block text-xs text-graphite-500">
                {[medicine.dose, medicine.frequency, medicine.duration, format.date(medicine.issuedOn)].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      </Part>
      {recording ? <RecordVitalsDialog patientId={patientId} encounterId={encounterId} onClose={() => setRecording(false)} /> : null}
    </>
  );
}

/**
 * One heading of the side column. A list that did not load says so, and offers to try again: it must not
 * read as "none". What was read before stays under that line, for an old list is better than no list.
 */
function Part({
  title,
  actions,
  query,
  empty,
  children,
}: {
  title: string;
  actions?: ReactNode;
  query: Pick<UseQueryResult, 'data' | 'isPending' | 'isError' | 'isFetching' | 'refetch'>;
  /** What to say when there is nothing. */
  empty: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <div className="mb-1.5 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {actions}
      </div>
      {query.isError ? (
        <NotRead query={query} className="mb-2">
          {t('clinical.notRead')}
        </NotRead>
      ) : null}
      {query.isPending ? (
        <Skeleton className="h-12" />
      ) : query.isError && (empty || query.data === undefined) ? null : empty ? (
        <p className="text-sm text-graphite-500">{empty}</p>
      ) : (
        children
      )}
    </section>
  );
}
