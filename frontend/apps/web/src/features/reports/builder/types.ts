/**
 * The report builder's own API (docs/32). A source describes itself — its fields, their types and
 * what each may be used for — so this module holds no per-source code: a new source is a server
 * definition and nothing else, exactly as a new report is.
 */

import type { ReportColumnType, ReportParameterDto, ReportResultDto } from '../types';

export interface ReportFieldDto {
  key: string;
  label: string;
  type: ReportColumnType;
  /** Whether rows may be grouped by it. */
  groupable: boolean;
  /** Whether it is the kind of number that adds up. */
  summable: boolean;
  isNumber: boolean;
  vocabulary?: string | null;
  lookup?: string | null;
}

export interface ReportSourceDto {
  id: string;
  name: string;
  description: string;
  category: string;
  parameters: ReportParameterDto[];
  fields: ReportFieldDto[];
}

export type ReportAggregate = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'countDistinct';

export type ReportGrain = 'day' | 'month' | 'year';

export interface BlueprintColumn {
  key: string;
  field?: string | null;
  formula?: string | null;
  label?: string | null;
  type?: ReportColumnType | null;
  group?: boolean;
  grain?: ReportGrain | null;
  aggregate?: ReportAggregate | null;
  total?: boolean;
  figure?: boolean;
}

export interface BlueprintFilter {
  field: string;
  operator: string;
  value?: string | null;
  valueTo?: string | null;
}

export interface BlueprintSort {
  key: string;
  descending: boolean;
}

export type ChartKind = 'columns' | 'bars';

export interface BlueprintChart {
  kind: ChartKind;
  label: string;
  values: string[];
}

export interface ReportBlueprint {
  source: string;
  columns: BlueprintColumn[];
  filters: BlueprintFilter[];
  sort: BlueprintSort[];
  limit?: number | null;
  chart?: BlueprintChart | null;
}

export interface CustomReportDto {
  id: number;
  /** What it is called in the report catalogue: `custom-7`. */
  reportId: string;
  name: string;
  description?: string | null;
  source: string;
  sourceName: string;
  category: string;
  isActive: boolean;
  blueprint: ReportBlueprint;
  createdAt: string;
  updatedAt?: string | null;
  rowVersion: string;
}

export interface SaveCustomReportRequest {
  name: string;
  description?: string | null;
  blueprint: ReportBlueprint;
  isActive: boolean;
  rowVersion?: string | null;
}

export interface PreviewReportRequest {
  blueprint: ReportBlueprint;
  arguments?: Record<string, string | null>;
}

export type PreviewResult = ReportResultDto;

/** The conditions a filter may use, in the order the dropdown offers them. */
export const FILTER_OPERATORS = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'between',
  'blank',
  'notBlank',
] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];

/** Which conditions suit which kind of field — a date is not "contains". */
export function operatorsFor(field: ReportFieldDto): readonly FilterOperator[] {
  if (field.isNumber || field.type === 'date' || field.type === 'datetime' || field.type === 'month') {
    return ['equals', 'notEquals', 'greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual', 'between', 'blank', 'notBlank'];
  }

  return FILTER_OPERATORS.filter((operator) => operator !== 'between');
}

export function takesNoValue(operator: string): boolean {
  return operator === 'blank' || operator === 'notBlank';
}

/** Which ways of working a column out across rows suit it. */
export function aggregatesFor(field: ReportFieldDto | null): readonly ReportAggregate[] {
  if (field === null) {
    return ['sum', 'avg', 'min', 'max'];
  }

  return field.isNumber
    ? ['sum', 'avg', 'min', 'max', 'count', 'countDistinct']
    : ['count', 'countDistinct', 'min', 'max'];
}

/** A key for a new column that nothing else in the blueprint is using. */
export function freeKey(blueprint: ReportBlueprint, wanted: string): string {
  const taken = new Set(blueprint.columns.map((column) => column.key));
  if (!taken.has(wanted)) return wanted;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${wanted}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The words a status field may hold, as they travel: a condition on one is chosen, not spelled. */
export const VOCABULARY_VALUES: Record<string, readonly string[]> = {
  gender: ['female', 'male', 'other', 'unknown'],
  appointmentStatus: ['scheduled', 'checkedIn', 'inConsultation', 'completed', 'cancelled', 'noShow'],
  encounterStatus: ['draft', 'inProgress', 'pendingReview', 'signed', 'amended', 'cancelled'],
  labOrderStatus: [
    'requested',
    'scheduled',
    'sampleCollected',
    'inProgress',
    'resultEntered',
    'verified',
    'released',
    'cancelled',
  ],
};

/** What a column of the finished report holds, which decides what its first and last mean. */
export function orderOf(
  column: BlueprintColumn | undefined,
  field: ReportFieldDto | null,
): 'number' | 'date' | 'text' {
  const counted =
    column?.aggregate != null && column.aggregate !== 'min' && column.aggregate !== 'max';
  if (counted || column?.formula != null || field === null || field.isNumber) return 'number';
  return field.type === 'date' || field.type === 'datetime' || field.type === 'month'
    ? 'date'
    : 'text';
}
