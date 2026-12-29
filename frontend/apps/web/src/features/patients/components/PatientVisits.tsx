import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { StatusDot, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { AppointmentDialog } from '@/features/appointments/AppointmentDialog';
import { AppointmentDrawer } from '@/features/appointments/AppointmentDrawer';
import { daysOverdue, isOpen } from '@/features/followUps/due';
import { FollowUpDialog } from '@/features/followUps/FollowUpDialog';
import { FollowUpDrawer } from '@/features/followUps/FollowUpDrawer';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES, routePath, type RouteKey } from '@/routes/access';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import {
  usePatientAppointments,
  usePatientEncounters,
  usePatientFollowUps,
  type PatientAppointmentRow,
} from '../api';

/** A finger gets 40px to hit; the line stays as high as its words. */
const REACH = 'inline-block pointer-coarse:-my-2.5 pointer-coarse:py-2.5';
const LINK = `${REACH} text-pen-700 underline-offset-2 hover:underline`;
const OPENS = `${REACH} text-start font-medium text-ink hover:text-pen-700 hover:underline`;

/** The list page with this patient chosen: searching, sorting, exporting and everything older are there. */
const listOf = (key: RouteKey, patientId: number) => `${ROUTES[key].path}?patientId=${patientId}`;

/** One thing worth knowing, on one line: what it is, the answer, and what can be done about it. */
function Line({ label, actions, children }: { label: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm sm:min-h-13">
      <dt className="w-full text-graphite-500 sm:w-36">{label}</dt>
      <dd className="flex min-w-0 flex-1 basis-56 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-graphite-600">{children}</dd>
      {actions ? <dd className="flex flex-wrap items-center gap-x-4 gap-y-2">{actions}</dd> : null}
    </div>
  );
}

/** Loading, or not read: never "none", which somebody would believe. */
function Answer({
  query,
  children,
}: {
  query: { isPending: boolean; isError: boolean; isFetching: boolean; refetch: () => unknown };
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (query.isPending) return <Skeleton className="h-4 w-56" />;
  if (query.isError)
    return (
      <>
        <span className="text-strike-700">{t('clinical.notRead')}</span>
        <Button size="sm" variant="quiet" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t('common.retry')}
        </Button>
      </>
    );
  return children;
}

function AppointmentWords({ row, onOpen }: { row: PatientAppointmentRow; onOpen: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <>
      <button type="button" className={OPENS} onClick={onOpen}>
        {format.dateTime(row.startsAt)}
      </button>
      <span>{row.doctorName}</span>
      {row.reason ? <span className="min-w-0 truncate">{row.reason}</span> : null}
      {/* Booked and seen are what the label already says. */}
      {row.status === 'scheduled' || row.status === 'completed' ? null : (
        <StatusDot tone={statusTone(row.status)}>{t(`appointments.statuses.${row.status}`)}</StatusDot>
      )}
    </>
  );
}

/**
 * What is ahead of a patient, one line each: the follow-up for whoever reads the clinical record, the
 * next appointment and, for a front desk without the list of visits below it, the last visit.
 */
export function PatientAhead({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const clinical = can(P.Clinical.View);
  const diary = can(P.Appointment.View);
  // The page's head offers one thing: a consultation to whoever may start one, a booking to the others.
  const booksHere = can(P.Encounter.Write) && can(P.Appointment.Manage);
  const followUps = usePatientFollowUps(patientId, clinical);
  const appointments = usePatientAppointments(patientId, diary);
  const [open, setOpen] = useState<{ kind: 'followUp' | 'appointment'; id: number } | null>(null);
  const [adding, setAdding] = useState<'followUp' | 'appointment' | null>(null);

  const today = format.today();
  // Read by due date, the earliest first.
  const [due, ...others] = (followUps.data?.data ?? []).filter(isOpen);
  const late = due ? daysOverdue(due, today) : 0;
  // Read newest first: the next one is the last of those still to come.
  const rows = appointments.data?.data ?? [];
  const next = rows.findLast(
    (row) => (row.status === 'scheduled' || row.status === 'checkedIn') && (format.dayOf(row.startsAt) ?? '') >= today,
  );
  const last = rows.find((row) => row.status === 'completed' || row.status === 'inConsultation');
  if (!clinical && !diary) return null;

  return (
    <>
      <dl className="divide-y divide-rule-subtle border-b border-rule">
        {clinical ? (
          <Line
            label={t('followUps.one')}
            actions={
              <>
                {followUps.data && followUps.data.totalRecords > 0 ? (
                  <Link className={LINK} to={listOf('followUps', patientId)}>
                    {t('followUps.seeAll')}
                  </Link>
                ) : null}
                {can(P.Clinical.FollowUp) ? (
                  <Button size="sm" onClick={() => setAdding('followUp')}>
                    {t('followUps.plan')}
                  </Button>
                ) : null}
              </>
            }
          >
            <Answer query={followUps}>
              {due ? (
                <>
                  <button type="button" className={OPENS} onClick={() => setOpen({ kind: 'followUp', id: due.id })}>
                    {t('followUps.due', { date: format.date(due.dueOn) })}
                  </button>
                  {late > 0 ? <StatusDot tone="strike">{t('followUps.overdueBy', { count: late })}</StatusDot> : null}
                  {due.status === 'booked' ? <StatusDot>{t('followUps.statuses.booked')}</StatusDot> : null}
                  <span>{due.doctorName}</span>
                  {others.length > 0 ? <span>{t('followUps.moreOpen', { count: others.length })}</span> : null}
                </>
              ) : (
                <span className="text-graphite-500">{t('followUps.noneOpen')}</span>
              )}
            </Answer>
          </Line>
        ) : null}
        {diary ? (
          <Line
            label={t('appointments.next')}
            actions={
              <>
                {clinical && appointments.data && appointments.data.totalRecords > 0 ? (
                  <Link className={LINK} to={listOf('appointments', patientId)}>
                    {t('appointments.seeAll')}
                  </Link>
                ) : null}
                {booksHere ? (
                  <Button size="sm" onClick={() => setAdding('appointment')}>
                    {t('appointments.book')}
                  </Button>
                ) : null}
              </>
            }
          >
            <Answer query={appointments}>
              {next ? (
                <AppointmentWords row={next} onOpen={() => setOpen({ kind: 'appointment', id: next.id })} />
              ) : (
                <span className="text-graphite-500">{t('appointments.noNext')}</span>
              )}
            </Answer>
          </Line>
        ) : null}
        {diary && !clinical ? (
          <Line label={t('appointments.lastVisit')}>
            <Answer query={appointments}>
              {last ? (
                <AppointmentWords row={last} onOpen={() => setOpen({ kind: 'appointment', id: last.id })} />
              ) : (
                <span className="text-graphite-500">{t('appointments.noLastVisit')}</span>
              )}
            </Answer>
          </Line>
        ) : null}
      </dl>
      {open?.kind === 'followUp' ? <FollowUpDrawer id={open.id} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'appointment' ? (
        <AppointmentDrawer id={open.id} onClose={() => setOpen(null)} onChanged={() => undefined} />
      ) : null}
      {adding === 'followUp' ? <FollowUpDialog patientId={patientId} onClose={() => setAdding(null)} /> : null}
      {adding === 'appointment' ? <AppointmentDialog seed={{ patientId }} onClose={() => setAdding(null)} /> : null}
    </>
  );
}

/** Every visit, newest first, as long as it is: the page scrolls, not a box inside it. */
export function PatientVisits({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const query = usePatientEncounters(patientId);
  const rows = query.data?.data ?? [];
  const total = query.data?.totalRecords ?? 0;
  return (
    <section aria-labelledby="patient-visits">
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="patient-visits" className="text-md font-semibold text-ink">
          {t('nav.encounters')}
        </h2>
        {total > 0 ? (
          <Link className={`text-sm ${LINK}`} to={listOf('encounters', patientId)}>
            {t('encounters.seeAll')}
          </Link>
        ) : null}
      </div>
      {query.isPending ? (
        <Skeleton className="h-48" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-graphite-500">{t('encounters.noneYet')}</p>
      ) : (
        <Card className="overflow-hidden">
          <Table label={t('nav.encounters')}>
            <thead>
              <tr>
                <Th>{t('encounters.visitDate')}</Th>
                <Th>{t('encounters.sections.chiefComplaint')}</Th>
                <Th className="hidden md:table-cell">{t('encounters.primaryDiagnosis')}</Th>
                <Th className="hidden md:table-cell">{t('fields.doctor')}</Th>
                <Th>{t('common.status')}</Th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-graphite-50">
                  <Td className="whitespace-nowrap">
                    <Link className={OPENS} to={routePath('encounterView', { id: row.id })} title={row.number}>
                      {format.date(row.visitDate)}
                    </Link>
                  </Td>
                  <Td>{row.chiefComplaint}</Td>
                  <Td className="hidden md:table-cell">{row.primaryDiagnosis}</Td>
                  <Td className="hidden md:table-cell">{row.doctorName}</Td>
                  <Td>
                    <StatusDot tone={statusTone(row.status)}>{t(`encounters.statuses.${row.status}`)}</StatusDot>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {rows.length < total ? (
        <p className="mt-3 text-sm text-graphite-500">{t('encounters.newestOf', { shown: rows.length, total })}</p>
      ) : null}
    </section>
  );
}
