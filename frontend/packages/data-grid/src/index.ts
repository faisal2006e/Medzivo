/**
 * @medicore/data-grid — public surface.
 *
 * Nothing outside this file is importable by a host application. That boundary
 * is what makes the internal reorganisation of the ported components (splitting
 * GridHeader, extracting the request builder, and so on) a non-breaking change.
 *
 * Styles are NOT imported by any component (G-13): the host imports
 * `@medicore/data-grid/styles.css` exactly once.
 */
export { default as ServerGrid } from './ServerGrid';
export type { ServerGridProps } from './ServerGrid';
export { Grid } from './components/Grid';
export { default as CardGrid } from './components/CardGrid';

export type {
  Column,
  ColumnSearch,
  GridProps,
  GridFilterBar,
  SortConfig,
  FilterConfig,
  FilterCondition,
  FilterOperator,
  FilterLogic,
  HeaderSearchConfig,
} from './types/grid';
export type { PDFExportOptions, GridExporters } from './types/export';
export type { CustomContextMenuItem } from './components/GridBody';

export { buildRequestedColumns } from './request/leanColumns';
export {
  buildRequestFilters,
  headerSearchOperator,
  isActiveCondition,
  isValuelessOperator,
  VALUELESS_OPERATORS,
} from './request/filters';
export type { RequestFilter } from './request/filters';
export {
  buildRequestPayload,
  buildExportRequestPayload,
  exportWindow,
  resolveMaxExportRows,
  DEFAULT_MAX_EXPORT_ROWS,
} from './request/buildRequest';
export type { GridSortState } from './request/buildRequest';
export { filterParamKey } from './url/filterParams';
export { applyColumnAccess, isSyntheticColumn } from './access/columnAccess';

export { cellRenderers, commonColumns } from './renderers/cellRenderers';
export { convertToGridColumns } from './renderers/columns';
export type { GridColDef } from './renderers/columns';
export { useGridData } from './hooks/useGridData';
export type { StandardApiResponse, UseGridDataReturn } from './hooks/useGridData';

export {
  registerGridExportFetcher,
  unregisterGridExportFetcher,
  getGridExportFetcher,
  registerGridRowsPeek,
  unregisterGridRowsPeek,
  getGridRowsPeek,
  registerGridTotalPeek,
  unregisterGridTotalPeek,
  getGridTotalPeek,
} from './registry/gridExportRegistry';
export type { GridExportFetcher, GridRowsPeek, GridTotalPeek } from './registry/gridExportRegistry';

export { useGridSettings, clearAllGridSettings } from './settings/useGridSettings';
export type { AggregateType, ColumnSettings } from './settings/useGridSettings';
export { useColumnAccessFilter } from './settings/useColumnAccessFilter';
export { GRID_SETTINGS_RESET_EVENT } from './settings/gridSettingsEvents';
export type { GridSettingsResetDetail } from './settings/gridSettingsEvents';

export {
  GridAdapterProvider,
  useGridAdapters,
  getGridAdapters,
  tryGetGridAdapters,
} from './adapters/GridAdapterProvider';
export type { GridAdapterProviderProps } from './adapters/GridAdapterProvider';
export { gridFormat } from './adapters/format';
export type { GridFormat, GridDateInput, GridDateInputProps } from './adapters/format';
export type * from './adapters/types';
