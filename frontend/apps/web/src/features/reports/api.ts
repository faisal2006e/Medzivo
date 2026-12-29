import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { lookup } from '@/api/lookup';
import { queryKeys } from '@/api/queryKeys';
import type { ReportRun } from './run';
import type {
  PickerKind,
  ReportArguments,
  ReportCatalogDto,
  ReportFavoritesDto,
  ReportResultDto,
} from './types';

/** The reports this user may run — the rest are not in it at all — and whether they may export. */
export function useReportCatalog() {
  return useQuery({
    queryKey: queryKeys.reports.catalog(),
    queryFn: () => apiGet<ReportCatalogDto>(API.REPORTS.CATALOG),
    staleTime: 5 * 60_000,
  });
}

export function useReportFavorites() {
  return useQuery({
    queryKey: queryKeys.reports.favorites(),
    queryFn: async () => (await apiGet<ReportFavoritesDto>(API.REPORTS.FAVORITES)).reportIds,
    staleTime: 5 * 60_000,
  });
}

/**
 * Stars and unstars. Optimistic: the star fills on the click and a failure
 * puts it back — waiting a round trip to light an icon feels broken. The
 * server keeps only real reports, each once, and its answer is the truth.
 */
export function useSaveFavorites() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (reportIds: string[]) =>
      apiPut<ReportFavoritesDto>(API.REPORTS.FAVORITES, { reportIds }),
    onMutate: async (reportIds) => {
      await client.cancelQueries({ queryKey: queryKeys.reports.favorites() });
      const previous = client.getQueryData<string[]>(queryKeys.reports.favorites());
      client.setQueryData(queryKeys.reports.favorites(), reportIds);
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) client.setQueryData(queryKeys.reports.favorites(), context.previous);
    },
    onSuccess: (saved) => client.setQueryData(queryKeys.reports.favorites(), saved.reportIds),
  });
}

export function runReport(reportId: string, args: ReportArguments): Promise<ReportResultDto> {
  return apiPost<ReportResultDto>(API.REPORTS.RUN(reportId), args);
}

/** The same run for a file or a print: Report.Export, the higher cap and its own audit entry. */
export function exportReport(reportId: string, args: ReportArguments): Promise<ReportResultDto> {
  return apiPost<ReportResultDto>(API.REPORTS.EXPORT(reportId), args);
}

/**
 * A run of a report. Every run is an audited act, so it happens when someone
 * asks — `attempt` is bumped by "Run again" — never because a window regained
 * focus or a component remounted.
 */
export function useReportRun(reportId: string, run: ReportRun | null, attempt: number) {
  return useQuery({
    queryKey: queryKeys.reports.run(reportId, run?.args ?? {}, attempt),
    queryFn: () => runReport(reportId, run!.args),
    enabled: run !== null && reportId !== '',
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

/**
 * A picker's options, from the reports API rather than the list's own screen:
 * someone who may run a customer report is not shown a customer picker that
 * answers 403 because they may not open the customer list.
 */
export function reportLookup(kind: PickerKind) {
  return lookup(API.REPORTS.LOOKUP(kind));
}
