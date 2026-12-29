import type { PatientDto } from '@/types/api';

/** A patient for tests: pass what the scenario needs. */
export function makePatient(overrides: Partial<PatientDto> = {}): PatientDto {
  return {
    id: 7,
    code: 'MR-000007',
    fullName: 'Amna Bibi',
    dateOfBirth: '1985-03-10',
    gender: 'female',
    bloodGroup: null,
    phone: '+92 321 5550017',
    email: null,
    nationalId: null,
    address: null,
    city: null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    emergencyContactRelation: null,
    branchId: 1,
    branchName: 'Main clinic',
    notes: null,
    allowEmail: false,
    allowSms: true,
    isActive: true,
    createdAt: '2026-12-01T09:00:00Z',
    rowVersion: 'v1',
    photoUrl: null,
    emergencyUntil: null,
    ...overrides,
  };
}
