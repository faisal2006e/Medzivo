import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull, idOrNull } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { DOCTOR_LOOKUP, PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type Answers, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { clinicDateTime, clinicInstant } from '@/features/clinical/time';
import { useVisitMinutes } from '@/features/doctors/api';
import { usePatient } from '@/features/patients/api';
import { useAuth } from '@/hooks/useAuth';
import type { AppointmentDto, BookAppointmentRequest } from '@/types/api';
import { useFormat } from '@/utils/format';

/** What a new appointment starts with: from a patient's page, or the follow-up it answers. */
export interface AppointmentSeed {
  patientId?: number;
  doctorId?: number;
  date?: string;
  reason?: string | null;
  followUpId?: number;
}

/** What an empty length means, in figures where they are known to whoever books. */
function UsualLength({ doctorId }: { doctorId: number | null }) {
  const { t } = useTranslation();
  const minutes = useVisitMinutes(doctorId);
  return minutes === null ? t('appointments.minutesHint') : t('appointments.minutesUsual', { count: minutes });
}

const usualLength = (values: Answers) => <UsualLength doctorId={idOrNull(String(values.doctorId))} />;

/** Books an appointment, or moves one. Times are typed on the clinic's clock, wherever this screen is. */
export function AppointmentDialog({
  appointment = null,
  seed = {},
  onClose,
  onSaved,
}: {
  appointment?: AppointmentDto | null;
  seed?: AppointmentSeed;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const { user } = useAuth();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const zone = format.settings.timeZone;
  const at = appointment ? clinicDateTime(appointment.startsAt, zone) : null;
  const patientId = appointment?.patientId ?? seed.patientId ?? null;
  // Opened from somebody's record, it does not ask who; it says it.
  const patient = usePatient(patientId).data;

  const fields = useMemo<FieldSpec[]>(
    () => [
      ...(patientId === null
        ? [{ name: 'patientId', label: t('fields.patient'), kind: 'select' as const, required: true, source: PATIENT_LOOKUP, wide: true }]
        : []),
      { name: 'doctorId', label: t('fields.doctor'), kind: 'select', required: true, source: DOCTOR_LOOKUP, wide: branch.field.length === 0 },
      ...branch.field,
      { name: 'date', label: t('appointments.date'), kind: 'date', required: true, third: true },
      { name: 'time', label: t('appointments.time'), kind: 'time', required: true, third: true },
      {
        name: 'minutes',
        label: t('appointments.minutes'),
        hint: usualLength,
        kind: 'whole',
        range: [5, 480],
        unit: t('appointments.minutesUnit'),
        third: true,
      },
      { name: 'reason', label: t('appointments.reason'), kind: 'long', rows: 2, max: 500, wide: true },
    ],
    [branch, patientId, t],
  );

  return (
    <FieldsDialog
      wide
      title={appointment ? t('appointments.move', { number: appointment.number }) : t('appointments.book')}
      description={appointment || patient ? [appointment?.patientName ?? patient?.fullName, appointment?.patientCode ?? patient?.code].join(' · ') : undefined}
      fields={fields}
      submitLabel={t(appointment ? 'appointments.moveAction' : 'appointments.book')}
      values={{
        patientId: patientId === null ? '' : String(patientId),
        doctorId: String(appointment?.doctorId ?? seed.doctorId ?? user?.doctor?.id ?? ''),
        branchId: appointment ? String(appointment.branchId) : branch.initial,
        date: at?.date ?? seed.date ?? format.today(),
        time: at?.time ?? '',
        minutes: appointment
          ? String(Math.round((Date.parse(appointment.endsAt) - Date.parse(appointment.startsAt)) / 60_000))
          : '',
        reason: appointment?.reason ?? seed.reason ?? '',
      }}
      onClose={onClose}
      // A slot that is taken is said under the time, which is what has to change.
      fieldMap={{ startsAt: 'time' }}
      onSubmit={async (values) => {
        const body: BookAppointmentRequest = {
          patientId: Number(values.patientId),
          doctorId: Number(values.doctorId),
          branchId: idOrNull(values.branchId),
          startsAt: clinicInstant(values.date, values.time, zone),
          minutes: idOrNull(values.minutes),
          reason: blankToNull(values.reason),
          followUpId: seed.followUpId ?? null,
        };
        const saved = appointment
          ? await apiPut<AppointmentDto>(API.APPOINTMENTS.DETAIL(appointment.id), body)
          : await apiPost<AppointmentDto>(API.APPOINTMENTS.LIST, body);
        toast.success(
          t(appointment ? 'appointments.moved' : 'appointments.booked', {
            name: saved.patientName,
            when: format.dateTime(saved.startsAt),
          }),
        );
        void invalidate();
        onSaved?.();
        onClose();
      }}
    />
  );
}
