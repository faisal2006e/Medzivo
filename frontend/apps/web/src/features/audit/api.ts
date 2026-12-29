import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { AuditLogDto, AuditLogFacetsDto } from './types';

/** One audit row, with its before and after (AuditLog.View). The log never changes, so it is read once. */
export function useAuditEntry(id: number | null) {
  return useQuery({
    queryKey: queryKeys.auditLogs.detail(id ?? 0),
    queryFn: ({ signal }) => apiGet<AuditLogDto>(API.AUDIT_LOGS.DETAIL(id!), undefined, signal),
    enabled: id !== null,
    staleTime: Infinity,
  });
}

/** The modules, actions and record types that occur — the filters' choices. */
export function useAuditFacets() {
  return useQuery({
    queryKey: queryKeys.auditLogs.facets(),
    queryFn: ({ signal }) => apiGet<AuditLogFacetsDto>(API.AUDIT_LOGS.FACETS, undefined, signal),
    staleTime: 60_000,
  });
}
