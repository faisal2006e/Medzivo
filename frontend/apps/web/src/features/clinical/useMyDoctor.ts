import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/hooks/useAuth';
import type { DoctorDto } from '@/types/api';

/** The signed-in doctor's own entry. A page that offers to sign asks early, so the question has the answer. */
export function useMyDoctor(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.doctors.mine(),
    queryFn: async ({ signal }) =>
      (await apiGet<DoctorDto | null>(API.DOCTORS.MINE, undefined, signal)) ?? null,
    enabled: enabled && user?.doctor != null,
    staleTime: 300_000,
  });
}
