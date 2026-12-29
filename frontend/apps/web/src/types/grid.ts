/**
 * Grid wire shapes (docs/11 §0.1 and §6).
 */

export interface IgnoredFilterDto {
  col: string;
  operator: string;
  value: unknown;
  reason: string;
}

export interface GridPageDto<TRow> {
  data: TRow[];
  /** Rows visible without the user's filters/search. */
  totalRecords: number;
  /** Rows matching the filters/search. */
  recordsFiltered: number;
  currentPage: number;
  pageSize: number;
  ignoredFilters?: IgnoredFilterDto[];
}

export type GridColumnDataType =
  'string' | 'number' | 'boolean' | 'date' | 'datetime' | 'time' | 'uuid';

export interface GridColumnAccessItemDto {
  field: string;
  allowedToView: boolean;
  displayName: string | null;
  sortOrder: number | null;
  width: number | null;
  aggregateType: string | null;
  isPinned: boolean | null;
  dataType: GridColumnDataType;
  filterable: boolean;
  sortable: boolean;
  exportable: boolean;
  aggregate: string | null;
}

export interface GridDefaultSortDto {
  column: string;
  direction: 'asc' | 'desc';
}

export interface GridColumnAccessDto {
  gridId: string;
  columns: GridColumnAccessItemDto[];
  defaultSort: GridDefaultSortDto | null;
  maxPageSize: number;
  maxExportRows: number;
  exportable: boolean;
  lastModified: string | null;
}

/** A PUT item. `null` means "inherit the default". */
export interface ColumnSettingDto {
  field: string;
  allowedToView: boolean;
  width: number | null;
  sortOrder: number | null;
  aggregateType: string | null;
  isPinned: boolean | null;
}

export interface SaveColumnSettingsRequest {
  gridId: string;
  columns: ColumnSettingDto[];
}

export interface GridVersionDto {
  gridId: string;
  version: string;
}
