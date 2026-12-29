import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';

/**
 * Master data — the clinic's branches — has one shape: a grid, a record, create/update without a row
 * version, activate/deactivate, delete (422 IN_USE while something still uses it) and "set as default".
 *
 * A master is DESCRIBED once (`createMasterApi`: its query-key module and its
 * endpoints) and every screen uses the same statically known hooks with that
 * description — so each list invalidates the same things the same way.
 */

export interface MasterEndpoints {
  LIST: string;
  DETAIL: (id: number | string) => string;
  ACTIVATE: (id: number | string) => string;
  DEACTIVATE: (id: number | string) => string;
  SET_DEFAULT?: (id: number | string) => string;
}

export type MasterModule = 'branches';

/** A master's description. The type parameters say what its record and its save request are. */
export interface MasterApi<TDto extends { id: number }, TSave> {
  module: MasterModule;
  endpoints: MasterEndpoints;
  /** Never set: carries the record and request types to the hooks. */
  readonly types?: { dto: TDto; save: TSave };
}

export function createMasterApi<TDto extends { id: number }, TSave>(
  module: MasterModule,
  endpoints: MasterEndpoints,
): MasterApi<TDto, TSave> {
  return { module, endpoints };
}

function useInvalidate(module: MasterModule) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys[module].all }),
      // The session names the branches its user works in.
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all }),
    ]);
}

export function useMasterDetail<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
  id: number | null,
): UseQueryResult<TDto> {
  return useQuery({
    queryKey: queryKeys[api.module].detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<TDto>(api.endpoints.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

export function useMasterCreate<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
): UseMutationResult<TDto, Error, TSave> {
  const invalidate = useInvalidate(api.module);
  return useMutation({
    mutationFn: (body: TSave) => apiPost<TDto>(api.endpoints.LIST, body),
    onSuccess: () => invalidate(),
  });
}

export function useMasterUpdate<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
): UseMutationResult<TDto, Error, { id: number; body: TSave }> {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(api.module);
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: TSave }) =>
      apiPut<TDto>(api.endpoints.DETAIL(id), body),
    onSuccess: (dto) => {
      queryClient.setQueryData(queryKeys[api.module].detail(dto.id), dto);
      return invalidate();
    },
  });
}

export function useMasterSetActive<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
): UseMutationResult<TDto | undefined, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidate(api.module);
  return useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      apiPost<TDto | undefined>(active ? api.endpoints.ACTIVATE(id) : api.endpoints.DEACTIVATE(id)),
    onSuccess: () => invalidate(),
  });
}

export function useMasterDelete<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
): UseMutationResult<void, Error, number> {
  const invalidate = useInvalidate(api.module);
  return useMutation({
    mutationFn: (id: number) => apiDelete(api.endpoints.DETAIL(id)),
    onSuccess: () => invalidate(),
  });
}

export function useMasterSetDefault<TDto extends { id: number }, TSave>(
  api: MasterApi<TDto, TSave>,
): UseMutationResult<TDto | undefined, Error, number> {
  const invalidate = useInvalidate(api.module);
  return useMutation({
    mutationFn: (id: number) => {
      const endpoint = api.endpoints.SET_DEFAULT;
      if (!endpoint) throw new Error(`${api.module} has no default record.`);
      return apiPost<TDto | undefined>(endpoint(id));
    },
    onSuccess: () => invalidate(),
  });
}
