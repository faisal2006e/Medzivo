import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useMyDoctor } from '@/features/clinical/useMyDoctor';
import { useAuth } from '@/hooks/useAuth';
import type { DoctorDto } from '@/types/api';
import { P } from '@/types/permissions';

/** How long this doctor's visits usually are, for whoever may read it: the doctor, and who sets doctors up. */
export function useVisitMinutes(doctorId: number | null): number | null {
  const { can, user } = useAuth();
  const mine = doctorId !== null && user?.doctor?.id === doctorId;
  const own = useMyDoctor(mine);
  const other = useQuery({
    queryKey: queryKeys.doctors.detail(doctorId ?? 0),
    queryFn: ({ signal }) => apiGet<DoctorDto>(API.DOCTORS.DETAIL(doctorId!), undefined, signal),
    enabled: doctorId !== null && !mine && can(P.Doctor.Manage),
  });
  return (mine ? own.data : other.data)?.visitMinutes ?? null;
}
