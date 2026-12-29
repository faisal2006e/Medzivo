import { statusTone, type Tone } from '@/components/ui/Badge';
import { translateKey } from '@/i18n';
import type {
  AppointmentStatus,
  EncounterStatus,
  FollowUpStatus,
  LabOrderStatus,
  PrescriptionStatus,
} from '@/types/api';

export const APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  'scheduled',
  'checkedIn',
  'inConsultation',
  'completed',
  'cancelled',
  'noShow',
];
export const ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  'draft',
  'inProgress',
  'pendingReview',
  'signed',
  'amended',
  'cancelled',
];
export const FOLLOW_UP_STATUSES: readonly FollowUpStatus[] = [
  'planned',
  'booked',
  'completed',
  'cancelled',
];
export const PRESCRIPTION_STATUSES: readonly PrescriptionStatus[] = [
  'draft',
  'signed',
  'dispensed',
  'cancelled',
];
export const LAB_ORDER_STATUSES: readonly LabOrderStatus[] = [
  'requested',
  'scheduled',
  'sampleCollected',
  'inProgress',
  'resultEntered',
  'verified',
  'released',
  'cancelled',
];

/** A status set as a grid's status column reads it: the words and the tone of each value. */
export function statusSet(
  words: string,
  values: readonly string[],
): Record<string, { label: string; tone: Tone }> {
  return Object.fromEntries(
    values.map((value) => [
      value,
      { label: translateKey(`${words}.${value}`), tone: statusTone(value) },
    ]),
  );
}
