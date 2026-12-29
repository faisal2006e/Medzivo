import type { TFunction } from 'i18next';
import { z } from 'zod';
import { blankToNull, createValidators, idOrNull } from '@/components/form/validation';
import type { Gender, PatientDto, SavePatientRequest } from '@/types/api';

export interface PatientFormValues {
  fullName: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup: string;
  phone: string;
  email: string;
  nationalId: string;
  address: string;
  city: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelation: string;
  branchId: string;
  notes: string;
  allowEmail: boolean;
  allowSms: boolean;
}

export const EMPTY_PATIENT: PatientFormValues = {
  fullName: '',
  dateOfBirth: '',
  gender: '',
  bloodGroup: '',
  phone: '',
  email: '',
  nationalId: '',
  address: '',
  city: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  emergencyContactRelation: '',
  branchId: '',
  notes: '',
  allowEmail: false,
  allowSms: false,
};

/** The server's limits, for UX (`SavePatientRequestValidator`). */
export function patientSchema(t: TFunction, today: string) {
  const v = createValidators(t);
  return z.object({
    fullName: v.requiredText(150),
    dateOfBirth: v
      .optionalDate()
      .refine((value) => value === '' || value <= today, t('clinical.dateInFuture')),
    gender: v.requiredSelect(),
    bloodGroup: z.string(),
    phone: v.optionalText(30),
    email: v.optionalEmail(),
    nationalId: v.optionalText(50),
    address: v.optionalText(500),
    city: v.optionalText(100),
    emergencyContactName: v.optionalText(150),
    emergencyContactPhone: v.optionalText(30),
    emergencyContactRelation: v.optionalText(50),
    branchId: z.string(),
    notes: v.optionalText(2000),
    allowEmail: z.boolean(),
    allowSms: z.boolean(),
  });
}

export function patientToValues(patient: PatientDto): PatientFormValues {
  return {
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth ?? '',
    gender: patient.gender,
    bloodGroup: patient.bloodGroup ?? '',
    phone: patient.phone ?? '',
    email: patient.email ?? '',
    nationalId: patient.nationalId ?? '',
    address: patient.address ?? '',
    city: patient.city ?? '',
    emergencyContactName: patient.emergencyContactName ?? '',
    emergencyContactPhone: patient.emergencyContactPhone ?? '',
    emergencyContactRelation: patient.emergencyContactRelation ?? '',
    branchId: patient.branchId === null ? '' : String(patient.branchId),
    notes: patient.notes ?? '',
    allowEmail: patient.allowEmail,
    allowSms: patient.allowSms,
  };
}

export function toSavePatient(
  values: PatientFormValues,
  rowVersion: string | null,
  confirmedNew: boolean,
): SavePatientRequest {
  return {
    fullName: values.fullName.trim(),
    dateOfBirth: blankToNull(values.dateOfBirth),
    gender: values.gender as Gender,
    bloodGroup: blankToNull(values.bloodGroup),
    phone: blankToNull(values.phone),
    email: blankToNull(values.email),
    nationalId: blankToNull(values.nationalId),
    address: blankToNull(values.address),
    city: blankToNull(values.city),
    emergencyContactName: blankToNull(values.emergencyContactName),
    emergencyContactPhone: blankToNull(values.emergencyContactPhone),
    emergencyContactRelation: blankToNull(values.emergencyContactRelation),
    branchId: idOrNull(values.branchId),
    notes: blankToNull(values.notes),
    allowEmail: values.allowEmail,
    allowSms: values.allowSms,
    rowVersion,
    confirmedNew,
  };
}
