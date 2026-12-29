import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { EmployeeDto, SaveEmployeeRequest } from './types';

export function useEmployee(id: number | null) {
  return useQuery({
    queryKey: queryKeys.employees.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<EmployeeDto>(API.EMPLOYEES.DETAIL(id!), undefined, signal),
    enabled: id !== null,
  });
}

function useInvalidateEmployees() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all }),
      // A user's page names their employee.
      queryClient.invalidateQueries({ queryKey: queryKeys.users.all }),
    ]);
}

export function useCreateEmployee() {
  const invalidate = useInvalidateEmployees();
  return useMutation({
    mutationFn: (body: SaveEmployeeRequest) => apiPost<EmployeeDto>(API.EMPLOYEES.LIST, body),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateEmployee(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateEmployees();
  return useMutation({
    mutationFn: (body: SaveEmployeeRequest) => apiPut<EmployeeDto>(API.EMPLOYEES.DETAIL(id), body),
    onSuccess: (employee) => {
      queryClient.setQueryData(queryKeys.employees.detail(id), employee);
      return invalidate();
    },
  });
}

export function useSetEmployeeActive() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateEmployees();
  return useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      apiPost<EmployeeDto>(active ? API.EMPLOYEES.ACTIVATE(id) : API.EMPLOYEES.DEACTIVATE(id)),
    onSuccess: (employee) => {
      queryClient.setQueryData(queryKeys.employees.detail(employee.id), employee);
      return invalidate();
    },
  });
}

export function useDeleteEmployee() {
  const invalidate = useInvalidateEmployees();
  return useMutation({
    mutationFn: (id: number) => apiDelete(API.EMPLOYEES.DETAIL(id)),
    onSuccess: () => invalidate(),
  });
}
