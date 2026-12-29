import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { MedicineDto, PrescriptionDto, PrescriptionLine, PrescriptionTemplateDto, PrescriptionWritingDto } from '@/types/api';

export function usePrescription(id: number | null) {
  return useQuery({
    queryKey: queryKeys.prescriptions.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<PrescriptionDto>(API.PRESCRIPTIONS.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

/** Whether the letter pad this doctor prints on carries Urdu beside the English. */
export function useWritesUrdu(doctorId: number | null, enabled: boolean): boolean {
  const writing = useQuery({
    queryKey: queryKeys.prescriptions.writing(doctorId),
    queryFn: ({ signal }) => apiGet<PrescriptionWritingDto>(API.PRESCRIPTIONS_WRITING, { doctorId }, signal),
    enabled,
  });
  return writing.data?.urdu ?? false;
}

export function usePrescriptionTemplates(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.prescriptionTemplates.list(),
    queryFn: ({ signal }) => apiGet<PrescriptionTemplateDto[]>(API.PRESCRIPTION_TEMPLATES.LIST, undefined, signal),
    enabled,
  });
}

export const EMPTY_LINE: PrescriptionLine = {
  medicineId: null,
  medicineName: '',
  genericName: null,
  strength: null,
  form: null,
  dose: null,
  route: null,
  frequency: null,
  duration: null,
  quantity: null,
  meal: 'any',
  instructions: null,
  instructionsUrdu: null,
};

export const lineOf = (medicine: MedicineDto): PrescriptionLine => ({
  ...EMPTY_LINE,
  medicineId: medicine.id,
  medicineName: medicine.name,
  genericName: medicine.genericName,
  strength: medicine.strength,
  form: medicine.form,
  route: medicine.route,
});
