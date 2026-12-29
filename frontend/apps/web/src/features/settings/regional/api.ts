import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { RegionalSettingsDto } from '@/types/auth';
import type { RegionalDto } from './types';

/** The business's language & region, with the choices the screen may offer. Any signed-in user may read it. */
export function useRegional() {
  return useQuery({
    queryKey: queryKeys.settings.regional(),
    queryFn: ({ signal }) => apiGet<RegionalDto>(API.SETTINGS.REGIONAL, undefined, signal),
  });
}

/** The usual settings for a country (`GB`), keeping the current language. */
export function fetchRegionalDefaults(country: string): Promise<RegionalSettingsDto> {
  return apiGet<RegionalSettingsDto>(API.SETTINGS.REGIONAL_DEFAULTS, { country });
}

/**
 * Saves the setting (Settings.Update). Everything cached was written the old
 * way — lookup hints are formatted by the server — so every other query
 * refetches too.
 */
export function useSaveRegional() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RegionalSettingsDto) =>
      apiPut<RegionalSettingsDto>(API.SETTINGS.REGIONAL, body),
    onSuccess: (settings) => {
      queryClient.setQueryData<RegionalDto>(queryKeys.settings.regional(), (current) =>
        current ? { ...current, settings } : current,
      );
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== queryKeys.settings.all[0],
      });
    },
  });
}
