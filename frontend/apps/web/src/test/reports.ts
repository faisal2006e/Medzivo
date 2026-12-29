import type {
  ReportCatalogDto,
  ReportDescriptorDto,
  ReportResultDto,
} from '@/features/reports/types';

/** The daily consultations report as the catalogue describes it. */
export function makeReport(overrides: Partial<ReportDescriptorDto> = {}): ReportDescriptorDto {
  return {
    id: 'consultations-daily',
    name: 'Daily consultations',
    category: 'clinical',
    description: 'The consultations of each day.',
    icon: 'calendar',
    keywords: ['visits'],
    parameters: [
      { kind: 'dateRange', required: true, default: 'month', arguments: ['from', 'to'] },
      { kind: 'branch', required: false, default: null, arguments: ['branchId'] },
    ],
    ...overrides,
  };
}

export const LAB_REPORT = makeReport({
  id: 'lab-tests',
  name: 'Tests done',
  category: 'laboratory',
  description: 'How often each test was asked for.',
  icon: 'flask',
  keywords: ['samples'],
  parameters: [{ kind: 'branch', required: false, default: null, arguments: ['branchId'] }],
});

export const PATIENT_REPORT = makeReport({
  id: 'patient-register',
  name: 'New patients',
  category: 'patients',
  description: 'Everyone registered in the period.',
  icon: 'userPlus',
  keywords: ['register'],
});

export function makeCatalog(overrides: Partial<ReportCatalogDto> = {}): ReportCatalogDto {
  return {
    reports: [makeReport(), LAB_REPORT, PATIENT_REPORT],
    canExport: true,
    ...overrides,
  };
}

/** A daily-consultations run over two days. */
export function makeDailyResult(overrides: Partial<ReportResultDto> = {}): ReportResultDto {
  return {
    report: makeReport(),
    columns: [
      {
        key: 'date',
        label: 'Date',
        type: 'date',
        total: false,
        requires: null,
        vocabulary: null,
        hidden: false,
      },
      {
        key: 'consultations',
        label: 'Consultations',
        type: 'number',
        total: true,
        requires: null,
        vocabulary: null,
        hidden: false,
      },
      {
        key: 'signed',
        label: 'Signed',
        type: 'number',
        total: true,
        requires: null,
        vocabulary: null,
        hidden: false,
      },
      {
        key: 'cancelled',
        label: 'Cancelled',
        type: 'number',
        total: true,
        requires: null,
        vocabulary: null,
        hidden: false,
      },
    ],
    rows: [
      { date: '2026-09-13', consultations: 3, signed: 2, cancelled: 1 },
      { date: '2026-09-14', consultations: 1, signed: 1, cancelled: 0 },
    ],
    summary: [
      {
        key: 'signed',
        label: 'Signed in the period',
        value: 1234,
        type: 'number',
        tone: null,
        requires: null,
      },
      { key: 'consultations', label: 'Consultations', value: 4, type: 'number', tone: null, requires: null },
      {
        key: 'share',
        label: 'Signed the same day',
        value: '32.1',
        type: 'percent',
        tone: 'positive',
        requires: null,
      },
    ],
    totals: { consultations: 4, signed: 3, cancelled: 1 },
    note: 'Cancelled ones are counted apart.',
    generatedAt: '2026-09-14T10:30:00.000Z',
    generatedBy: 'Aisha Khan',
    totalRows: 2,
    truncated: false,
    arguments: { from: '2026-09-01', to: '2026-09-14', branchId: null },
    ...overrides,
  };
}
