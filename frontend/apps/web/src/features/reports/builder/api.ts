import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import type {
  CustomReportDto,
  PreviewReportRequest,
  PreviewResult,
  ReportSourceDto,
  SaveCustomReportRequest,
} from './types';

/** The report builder (docs/32 §3). Everything here needs Report.Build. */
export const builderApi = {
  sources: (signal?: AbortSignal) => apiGet<ReportSourceDto[]>(API.REPORT_BUILDER.SOURCES, undefined, signal),

  list: (signal?: AbortSignal) => apiGet<CustomReportDto[]>(API.REPORT_BUILDER.LIST, undefined, signal),

  get: (id: number, signal?: AbortSignal) => apiGet<CustomReportDto>(API.REPORT_BUILDER.ONE(id), undefined, signal),

  create: (body: SaveCustomReportRequest) => apiPost<CustomReportDto>(API.REPORT_BUILDER.LIST, body),

  update: (id: number, body: SaveCustomReportRequest) => apiPut<CustomReportDto>(API.REPORT_BUILDER.ONE(id), body),

  remove: (id: number) => apiDelete<void>(API.REPORT_BUILDER.ONE(id)),

  /** What the blueprint on the screen would answer, without saving it. */
  preview: (body: PreviewReportRequest, signal?: AbortSignal) =>
    apiPost<PreviewResult>(API.REPORT_BUILDER.PREVIEW, body, { signal }),
};
