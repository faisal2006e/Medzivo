import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { DashboardChartsDto, DashboardSummaryDto } from '@/types/api';

/** The period the dashboard asks for; no branch is every branch the person works in. */
export interface DashboardRange {
  from: string;
  to: string;
  branchId: string;
}

const params = ({ from, to, branchId }: DashboardRange) => ({ from, to, ...(branchId ? { branchId } : {}) });

/** Kept for a minute and refreshed when the window comes back: a dashboard is glanced at, not studied. */
const FRESH_FOR = 60_000;

export function useDashboardSummary(range: DashboardRange) {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(range),
    queryFn: ({ signal }) => apiGet<DashboardSummaryDto>(API.DASHBOARD.SUMMARY, params(range), signal),
    staleTime: FRESH_FOR,
    placeholderData: keepPreviousData,
  });
}

export function useDashboardCharts(range: DashboardRange) {
  return useQuery({
    queryKey: queryKeys.dashboard.charts(range),
    queryFn: ({ signal }) => apiGet<DashboardChartsDto>(API.DASHBOARD.CHARTS, params(range), signal),
    staleTime: FRESH_FOR,
    placeholderData: keepPreviousData,
  });
}
