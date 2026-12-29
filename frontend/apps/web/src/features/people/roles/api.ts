import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type {
  CreateRoleRequest,
  PermissionGroupDto,
  RoleDto,
  UpdateRolePermissionsRequest,
  UpdateRoleRequest,
} from './types';

export function useRole(id: number | null) {
  return useQuery({
    queryKey: queryKeys.roles.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<RoleDto>(API.ROLES.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

/** The permission catalog, grouped by module. Defined in code server-side, so it changes with a release, not a click. */
export function usePermissionCatalog() {
  return useQuery({
    queryKey: queryKeys.permissions.catalog(),
    queryFn: ({ signal }) =>
      apiGet<PermissionGroupDto[]>(API.PERMISSIONS.CATALOG, undefined, signal),
    staleTime: 30 * 60_000,
  });
}

function useInvalidateRoles() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.users.all }),
    ]);
}

export function useCreateRole() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (body: CreateRoleRequest) => apiPost<RoleDto>(API.ROLES.LIST, body),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateRole(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (body: UpdateRoleRequest) => apiPut<RoleDto>(API.ROLES.DETAIL(id), body),
    onSuccess: (role) => {
      queryClient.setQueryData(queryKeys.roles.detail(id), role);
      return invalidate();
    },
  });
}

export function useUpdateRolePermissions(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (body: UpdateRolePermissionsRequest) =>
      apiPut<RoleDto>(API.ROLES.PERMISSIONS(id), body),
    onSuccess: (role) => {
      queryClient.setQueryData(queryKeys.roles.detail(id), role);
      return invalidate();
    },
  });
}

export function useDeleteRole() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (id: number) => apiDelete(API.ROLES.DETAIL(id)),
    onSuccess: () => invalidate(),
  });
}
