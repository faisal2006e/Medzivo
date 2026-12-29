import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { apiGet, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { DetailRow } from '@/components/ui/DetailItem';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/ErrorState';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useChange } from '@/features/clinical/change';
import { StatusBadge } from '@/features/clinical/StatusBadge';
import { PatientBrief, PatientPhone } from '@/features/patients/components/PatientBrief';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import type { AppointmentDto, EncounterDto, StartEncounterRequest } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { AppointmentDialog } from './AppointmentDialog';

/**
 * One appointment, named after its patient: the number to call, when and with whom, and the one step
 * that comes next. What happens less often (moving it, or its not happening) is in the menu.
 */
export function AppointmentDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const { can } = useAuth();
  const change = useChange();
  const [moving, setMoving] = useState(false);
  const [ending, setEnding] = useState<'cancel' | 'noShow' | null>(null);
  const query = useQuery({
    queryKey: queryKeys.appointments.detail(id),
    queryFn: ({ signal }) => apiGet<AppointmentDto>(API.APPOINTMENTS.DETAIL(id), undefined, signal),
  });
  const appointment = query.data;
  const manage = can(P.Appointment.Manage);
  const waiting = appointment?.status === 'scheduled' || appointment?.status === 'checkedIn';

  const seen = appointment !== undefined && appointment.encounterId !== null && can(P.Clinical.View);
  const mayBegin = !seen && waiting && can(P.Encounter.Write);
  const booked = appointment?.status === 'scheduled';
  const mayArrive = manage && booked;

  const checkIn = async () => {
    const saved = await change.run(
      () => apiPost<AppointmentDto>(API.APPOINTMENTS.CHECK_IN(id)),
      t('appointments.checkedIn', { name: appointment?.patientName }),
    );
    if (saved) onChanged();
  };

  const begin = async () => {
    const body: StartEncounterRequest = { appointmentId: id, patientId: null, doctorId: null, branchId: null };
    const encounter = await change.run(() => apiPost<EncounterDto>(API.ENCOUNTERS.LIST, body));
    if (!encounter) return;
    onChanged();
    onClose();
    navigate(routePath('encounterView', { id: encounter.id }));
  };

  const rare: ActionMenuItem[] = [
    // Whoever is seen without having been checked in: still possible, no longer the first thing offered.
    ...(mayBegin && mayArrive
      ? [{ key: 'begin', label: t('encounters.start'), disabled: change.busy, onSelect: () => void begin() }]
      : []),
    ...(mayArrive
      ? [
          { key: 'move', label: t('appointments.moveAction'), onSelect: () => setMoving(true) },
          { key: 'noShow', label: t('appointments.markNoShow'), separated: true, onSelect: () => setEnding('noShow') },
        ]
      : []),
    ...(manage && waiting
      ? [{ key: 'cancel', label: t('appointments.cancel'), danger: true, onSelect: () => setEnding('cancel') }]
      : []),
  ];

  return (
    <Drawer
      title={appointment?.patientName ?? t('appointments.one')}
      description={
        appointment ? (
          <>
            <PatientPhone patientId={appointment.patientId} />
            <p className="mt-2 text-ink">
              {format.dateTime(appointment.startsAt)} – {format.time(appointment.endsAt)}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-graphite-600">
              {appointment.doctorName}
              <StatusBadge of="appointments" status={appointment.status} />
            </p>
          </>
        ) : undefined
      }
      onClose={onClose}
      footer={
        appointment && (rare.length > 0 || seen || mayBegin) ? (
          <>
            {/* A menu beside the next step; where there is none, what is left is said outright. */}
            {rare.length === 1 && !seen && !mayBegin && !mayArrive ? (
              <Button onClick={rare[0]?.onSelect}>{rare[0]?.label}</Button>
            ) : rare.length > 0 ? (
              <ActionMenu size="md" label={t('appointments.actions', { name: appointment.patientName })} items={rare} />
            ) : null}
            {mayArrive ? (
              <Button variant="primary" busy={change.busy} onClick={() => void checkIn()}>
                {t('appointments.checkIn')}
              </Button>
            ) : seen ? (
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  navigate(routePath('encounterView', { id: appointment.encounterId! }));
                }}
              >
                {t('appointments.openConsultation')}
              </Button>
            ) : mayBegin ? (
              <Button variant="primary" busy={change.busy} onClick={() => void begin()}>
                {t('encounters.start')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {query.isPending ? (
        <Skeleton className="h-48" />
      ) : !appointment ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="space-y-4">
          <PatientBrief patientId={appointment.patientId} name={appointment.patientName} />
          <dl className="border-t border-rule-subtle pt-3">
            <DetailRow label={t('appointments.reason')}>
              {appointment.reason ? (
                <span className="whitespace-pre-line">{appointment.reason}</span>
              ) : (
                <span className="text-graphite-500">{t('patients.missing')}</span>
              )}
            </DetailRow>
            <DetailRow label={t('fields.branch')}>{appointment.branchName}</DetailRow>
            {appointment.checkedInAt ? (
              <DetailRow label={t('appointments.arrivedAt')}>{format.dateTime(appointment.checkedInAt)}</DetailRow>
            ) : null}
            {appointment.cancelReason ? (
              <DetailRow label={t('clinical.cancelReason')}>{appointment.cancelReason}</DetailRow>
            ) : null}
            <DetailRow label={t('fields.number')}>{appointment.number}</DetailRow>
          </dl>
        </div>
      )}
      {moving && appointment ? (
        <AppointmentDialog appointment={appointment} onClose={() => setMoving(false)} onSaved={onChanged} />
      ) : null}
      {ending ? (
        <ReasonDialog
          title={t(ending === 'cancel' ? 'appointments.cancelTitle' : 'appointments.noShowTitle')}
          description={appointment ? `${appointment.patientName}, ${format.dateTime(appointment.startsAt)}` : undefined}
          label={t('fields.reason')}
          confirmLabel={t(ending === 'cancel' ? 'appointments.cancel' : 'appointments.markNoShow')}
          dismissLabel={t('appointments.keep')}
          destructive
          pending={change.busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={500}
          onClose={() => setEnding(null)}
          onConfirm={(reason) =>
            void change
              .run(() => apiPost<AppointmentDto>(API.APPOINTMENTS.CANCEL(id), { reason, noShow: ending === 'noShow' }), t('appointments.ended'))
              .then((done) => {
                if (!done) return;
                setEnding(null);
                onChanged();
              })
          }
        />
      ) : null}
    </Drawer>
  );
}
