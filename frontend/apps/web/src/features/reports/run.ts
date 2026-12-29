import { isRangePreset, presetRange, type RangePreset } from './dates';
import type { ReportArguments, ReportDescriptorDto } from './types';

/**
 * A run, as the viewer's address carries it (docs/10 §3: the parameters
 * travel in the URL query, so a tab restored after a reload runs the same
 * report again, and a link to it can be shared).
 *
 * A date PRESET travels as its name, not its dates: "This month", reopened
 * next month, means next month. Only a custom range keeps its dates.
 */
export interface ReportRun {
  args: ReportArguments;
  preset: RangePreset | null;
}

const PRESET_PARAM = 'preset';

/**
 * The run a query string asks for, with the report's own starting choices for
 * anything it leaves out — so `/reports/sales-daily` alone runs this month.
 * Only arguments the report asks for are read.
 */
export function runFromSearch(
  report: ReportDescriptorDto,
  search: string,
  today: string,
): ReportRun {
  const params = new URLSearchParams(search);
  const args: ReportArguments = {};
  let preset: RangePreset | null = null;

  for (const parameter of report.parameters) {
    if (parameter.kind === 'dateRange') {
      const named = params.get(PRESET_PARAM);
      const from = params.get('from');
      const to = params.get('to');
      if (isRangePreset(named)) {
        preset = named;
        Object.assign(args, presetRange(named, today));
      } else if (from && to) {
        args.from = from;
        args.to = to;
      } else if (isRangePreset(parameter.default)) {
        preset = parameter.default;
        Object.assign(args, presetRange(parameter.default, today));
      }
      continue;
    }

    for (const name of parameter.arguments) {
      const value = params.get(name);
      if (value) args[name] = value;
    }

    if (parameter.kind === 'date' && !args.on && parameter.default === 'today') args.on = today;
  }

  return { args, preset };
}

/** The query string for a run: a preset by name, otherwise the dates; keys in a stable order. */
export function searchFromRun(run: ReportRun): string {
  const params = new URLSearchParams();
  const entries = Object.entries(run.args)
    .filter(([key, value]) => value !== '' && !(run.preset && (key === 'from' || key === 'to')))
    .toSorted(([a], [b]) => a.localeCompare(b));
  if (run.preset) params.set(PRESET_PARAM, run.preset);
  for (const [key, value] of entries) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/* ── Remembered runs and the recent list (this browser, per user) ─────────── */

const MEMORY = (userId: number, reportId: string) => `medicore.reports.${userId}.${reportId}`;
const RECENT = (userId: number) => `medicore.reports.${userId}.recent`;
const RECENT_SIZE = 8;

export function rememberRun(userId: number, reportId: string, run: ReportRun): void {
  try {
    localStorage.setItem(MEMORY(userId, reportId), JSON.stringify(run));
    const recent = recentReports(userId).filter((id) => id !== reportId);
    recent.unshift(reportId);
    localStorage.setItem(RECENT(userId), JSON.stringify(recent.slice(0, RECENT_SIZE)));
  } catch {
    /* Private mode, or storage full: the run still happens, it just is not remembered. */
  }
}

export function rememberedRun(userId: number, reportId: string): ReportRun | null {
  try {
    const raw = localStorage.getItem(MEMORY(userId, reportId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReportRun> | null;
    if (!parsed || typeof parsed.args !== 'object' || parsed.args === null) return null;
    const args = Object.fromEntries(
      Object.entries(parsed.args).filter(([, value]) => typeof value === 'string'),
    ) as ReportArguments;
    return { args, preset: isRangePreset(parsed.preset) ? parsed.preset : null };
  } catch {
    return null;
  }
}

/** The reports this user ran last, newest first. */
export function recentReports(userId: number): string[] {
  try {
    const raw = localStorage.getItem(RECENT(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
