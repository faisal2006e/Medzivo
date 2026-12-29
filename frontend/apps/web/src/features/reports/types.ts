/**
 * The reports API (docs/16 §1). A report arrives describing itself — the
 * questions it asks, its columns and how each is drawn — so this module holds
 * no per-report code: a new report is a server definition and nothing else.
 */

export type ReportCategory = 'patients' | 'clinical' | 'laboratory';

/** Display order of the categories, which is also the order of the catalogue's sections. */
export const REPORT_CATEGORIES: readonly ReportCategory[] = ['patients', 'clinical', 'laboratory'];

export type ParameterKind = 'dateRange' | 'date' | 'month' | 'branch' | 'doctor' | 'patient';

/** The kinds answered with a record picked from a server list (`GET /reports/lookups/{kind}`). */
export const PICKER_KINDS = ['branch', 'doctor', 'patient'] as const satisfies readonly ParameterKind[];

export type PickerKind = (typeof PICKER_KINDS)[number];

export interface ReportParameterDto {
  kind: ParameterKind;
  required: boolean;
  /** What the dialog starts with, and what the server assumes when nothing is sent. */
  default: string | null;
  /** The argument names this kind answers with: `from`/`to`, `branchId`, … */
  arguments: string[];
}

export interface ReportDescriptorDto {
  id: string;
  name: string;
  category: ReportCategory;
  description: string;
  icon: string;
  keywords: string[];
  parameters: ReportParameterDto[];
}

export interface ReportCatalogDto {
  reports: ReportDescriptorDto[];
  canExport: boolean;
}

export type ReportColumnType =
  | 'text'
  | 'code'
  | 'number'
  | 'quantity'
  | 'money'
  | 'percent'
  | 'date'
  | 'month'
  | 'datetime'
  | 'status';

export interface ReportColumnDto {
  key: string;
  label: string;
  type: ReportColumnType;
  /** The footer shows the server's total of this column, over the whole result. */
  total: boolean;
  requires: string | null;
  /** For a status column: the closed set its values come from. */
  vocabulary: string | null;
  /** Travels with the rows but is neither shown nor exported. */
  hidden: boolean;
}

/** Money and quantities are decimal strings; counts are numbers. */
export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

export type FigureTone = 'positive' | 'negative' | 'warning';

export interface ReportFigureDto {
  key: string;
  label: string;
  value: ReportCell;
  type: ReportColumnType;
  tone: FigureTone | null;
  requires: string | null;
}

export interface ReportResultDto {
  report: ReportDescriptorDto;
  columns: ReportColumnDto[];
  rows: ReportRow[];
  summary: ReportFigureDto[];
  totals: Record<string, ReportCell>;
  note: string | null;
  generatedAt: string;
  generatedBy: string | null;
  totalRows: number;
  truncated: boolean;
  /** The arguments as the report used them — a preset turned into its dates. */
  arguments: Record<string, string | null>;
  /** A picture of the rows, for a built report that asked for one (docs/32 §4). */
  chart?: ReportChartDto | null;
}

export interface ReportChartDto {
  kind: 'columns' | 'bars';
  /** The column whose values label the columns or bars. */
  label: string;
  /** The columns measured. */
  values: string[];
}

export interface ReportFavoritesDto {
  reportIds: string[];
}

/** What the Run dialog produced: argument name to value, only the ones set. */
export type ReportArguments = Record<string, string>;
