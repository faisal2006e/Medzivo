import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { LetterPadDto } from '@/types/api';

export function useLetterPads() {
  return useQuery({
    queryKey: queryKeys.letterPads.list(),
    queryFn: ({ signal }) => apiGet<LetterPadDto[]>(API.LETTER_PADS.LIST, undefined, signal),
  });
}
