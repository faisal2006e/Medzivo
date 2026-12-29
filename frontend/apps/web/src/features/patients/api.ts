import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { GridPageDto } from '@/types/grid';
import type {
  AllergyDto,
  AppointmentStatus,
  ConsentDto,
  EncounterStatus,
  FollowUpStatus,
  LetterDto,
  PatientBackgroundDto,
  PatientDto,
  PortalAccessDto,
  TimelineItemDto,
  VitalSetDto,
} from '@/types/api';

export function usePatient(id: number | null) {
  return useQuery({
    queryKey: queryKeys.patients.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<PatientDto>(API.PATIENTS.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

export function useBackground(id: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.patients.background(id),
    queryFn: ({ signal }) =>
      apiGet<PatientBackgroundDto>(API.PATIENTS.BACKGROUND(id), undefined, signal),
    enabled,
  });
}

export function useAllergies(id: number | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.patients.allergies(id ?? 0),
    queryFn: ({ signal }) => apiGet<AllergyDto[]>(API.PATIENTS.ALLERGIES(id!), undefined, signal),
    enabled: enabled && id !== null,
  });
}

export function useTimeline(id: number, encounterId: number | null = null) {
  return useQuery({
    queryKey: queryKeys.patients.timeline(id, encounterId),
    queryFn: ({ signal }) =>
      apiGet<TimelineItemDto[]>(
        API.PATIENTS.TIMELINE(id),
        encounterId === null ? undefined : { encounterId },
        signal,
      ),
  });
}

export function useVitals(id: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.patients.vitals(id),
    queryFn: ({ signal }) => apiGet<VitalSetDto[]>(API.PATIENTS.VITALS(id), undefined, signal),
    enabled,
  });
}

/** Enough for any one patient's record; the list page, with this patient chosen, has the rest. */
const ROWS = { startRow: 0, endRow: 100 };

/** A row of the diary, as this patient's record shows it. */
export interface PatientAppointmentRow {
  id: number;
  startsAt: string;
  status: AppointmentStatus;
  doctorName: string;
  reason: string | null;
}

/** This patient's appointments, the latest first: those to come, then those that were. */
export function usePatientAppointments(patientId: number, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.appointments.all, 'ofPatient', { patientId }],
    queryFn: ({ signal }) =>
      apiGet<GridPageDto<PatientAppointmentRow>>(
        API.APPOINTMENTS.LIST,
        { ...ROWS, sortColumn: 'startsAt', sortDirection: 'desc', columns: 'startsAt,status,doctorName,reason', patientId },
        signal,
      ),
    enabled,
  });
}

export interface PatientFollowUpRow {
  id: number;
  dueOn: string;
  status: FollowUpStatus;
  doctorName: string;
}

/** This patient's follow-ups by the day they are due. The latest are read, so the open ones are among them. */
export function usePatientFollowUps(patientId: number, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.followUps.all, 'ofPatient', { patientId }],
    queryFn: ({ signal }) =>
      apiGet<GridPageDto<PatientFollowUpRow>>(
        API.FOLLOW_UPS.LIST,
        { ...ROWS, sortColumn: 'dueOn', sortDirection: 'desc', columns: 'dueOn,status,doctorName', patientId },
        signal,
      ),
    select: (page) => ({ ...page, data: page.data.toReversed() }),
    enabled,
  });
}

export interface PatientEncounterRow {
  id: number;
  number: string;
  visitDate: string;
  status: EncounterStatus;
  chiefComplaint: string | null;
  primaryDiagnosis: string | null;
  doctorName: string;
}

/** This patient's visits, newest first, which is the server's own order. */
export function usePatientEncounters(patientId: number) {
  return useQuery({
    queryKey: [...queryKeys.encounters.all, 'ofPatient', { patientId }],
    queryFn: ({ signal }) =>
      apiGet<GridPageDto<PatientEncounterRow>>(
        API.ENCOUNTERS.LIST,
        {
          ...ROWS,
          columns: 'number,visitDate,status,chiefComplaint,primaryDiagnosis,doctorName',
          patientId,
        },
        signal,
      ),
  });
}

export function useConsents(id: number) {
  return useQuery({
    queryKey: queryKeys.patients.consents(id),
    queryFn: ({ signal }) => apiGet<ConsentDto[]>(API.PATIENTS.CONSENTS(id), undefined, signal),
  });
}

export function useLetters(id: number) {
  return useQuery({
    queryKey: queryKeys.patients.letters(id),
    queryFn: ({ signal }) => apiGet<LetterDto[]>(API.LETTERS.LIST, { patientId: id }, signal),
  });
}

export function usePortalAccess(id: number, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.patients.portal(id),
    queryFn: ({ signal }) => apiGet<PortalAccessDto>(API.PATIENTS.PORTAL(id), undefined, signal),
    enabled,
  });
}
