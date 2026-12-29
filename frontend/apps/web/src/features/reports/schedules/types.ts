/** Reports that send themselves (docs/32 §6). */

export type ReportCadence = 'daily' | 'weekly' | 'monthly';

export type DeliveryResult = 'sent' | 'empty' | 'failed' | 'refused';

export type WeekDay = 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday';

/** The date ranges a schedule can work out afresh each time it runs. */
export const DATE_PRESETS = ['today', 'yesterday', 'week', 'month', 'lastMonth', 'year'] as const;

export type DatePreset = (typeof DATE_PRESETS)[number];

export interface ReportScheduleDto {
  id: number;
  name: string;
  reportId: string;
  reportName: string;
  cadence: ReportCadence;
  /** `21:00:00` in the clinic's own time zone. */
  timeOfDay: string;
  dayOfWeek: WeekDay;
  dayOfMonth: number;
  arguments: Record<string, string | null>;
  datePreset: DatePreset | null;
  recipients: string[];
  /** Copied in, in the open. */
  cc: string[];
  /** Copied in without the others knowing. */
  bcc: string[];
  /** One message each, so nobody sees who else is on the list. Never true with CC or BCC. */
  separateCopies: boolean;
  /** The designed email it goes out in (docs/33), or null for the clinic's default. */
  emailTemplateId: number | null;
  attachFile: boolean;
  isActive: boolean;
  /** Whose permissions it runs with. */
  ownerName: string;
  ownerCanStillRunIt: boolean;
  nextRunUtc: string;
  lastRunUtc: string | null;
  rowVersion: string;
}

export interface SaveReportScheduleRequest {
  name: string;
  reportId: string;
  cadence: ReportCadence;
  timeOfDay: string;
  dayOfWeek: WeekDay;
  dayOfMonth: number;
  arguments?: Record<string, string | null> | null;
  datePreset?: DatePreset | null;
  recipients: string[];
  cc?: string[] | null;
  bcc?: string[] | null;
  separateCopies?: boolean;
  emailTemplateId?: number | null;
  attachFile: boolean;
  isActive: boolean;
  rowVersion?: string | null;
}

/** Sending one now: to everybody, or as a test to one address. */
export interface RunReportScheduleRequest {
  test: boolean;
  to?: string | null;
}

export interface ReportDeliveryDto {
  id: number;
  runAtUtc: string;
  result: DeliveryResult;
  rows: number;
  recipients: string[];
  detail: string | null;
  /** A run somebody asked for to see what arrives, rather than one the clock asked for. */
  isTest: boolean;
}

export const WEEK_DAYS: readonly WeekDay[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

/** `21:00:00` → `21:00`, which is what a time input wants. */
export function toTimeInput(value: string): string {
  return value.slice(0, 5);
}

/** `21:00` → `21:00:00`, which is what the API wants. */
export function fromTimeInput(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

/** A line of addresses, as a person types them. */
export function splitRecipients(value: string): string[] {
  return value
    .split(/[,;\n]/)
    .map((address) => address.trim())
    .filter((address) => address.length > 0);
}
