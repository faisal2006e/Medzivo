import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { CreateUserRequest, ResetPasswordRequest, UpdateUserRequest, UserDto } from './types';

/**
 * React Query hooks for users. Every write invalidates the modules whose
 * figures it moves: users, and roles (user counts) and employees (the linked
 * username) — the grids themselves re-fetch through their refresh token.
 */

function useInvalidatePeople() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.users.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all }),
    ]);
}

export function useUser(id: number | null) {
  return useQuery({
    queryKey: queryKeys.users.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<UserDto>(API.USERS.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

export function useCreateUser() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (body: CreateUserRequest) => apiPost<UserDto>(API.USERS.LIST, body),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateUser(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (body: UpdateUserRequest) => apiPut<UserDto>(API.USERS.DETAIL(id), body),
    onSuccess: (user) => {
      queryClient.setQueryData(queryKeys.users.detail(id), user);
      return invalidate();
    },
  });
}

export function useSetUserActive() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      apiPost<UserDto>(active ? API.USERS.ACTIVATE(id) : API.USERS.DEACTIVATE(id)),
    onSuccess: (user) => {
      queryClient.setQueryData(queryKeys.users.detail(user.id), user);
      return invalidate();
    },
  });
}

export function useResetUserPassword() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: ResetPasswordRequest }) =>
      apiPost<void>(API.USERS.RESET_PASSWORD(id), body),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteUser() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: number) => apiDelete(API.USERS.DETAIL(id)),
    onSuccess: () => invalidate(),
  });
}

/** For a lost phone: they set up a new one the next time they sign in, if the clinic asks for it. */
export function useResetAuthenticator() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: number) => apiPost<void>(API.USERS.RESET_AUTHENTICATOR(id)),
    onSuccess: () => invalidate(),
  });
}
