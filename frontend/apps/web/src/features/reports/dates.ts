/**
 * Date presets for the Run dialog, on the business's calendar.
 *
 * All arithmetic is on `yyyy-MM-dd` strings through UTC, never on local
 * `Date`s: a local midnight inside a daylight-saving jump does not exist, and
 * "add one day" across it can land on the same date twice. The presets mean
 * what the server's do (ReportParameterKinds.Preset), so a report started with
 * nothing chosen and one started with "This month" show the same days.
 */

export const RANGE_PRESETS = ['today', 'yesterday', 'week', 'month', 'lastMonth', 'year'] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number];

/** The longest range a report takes: two years and a day (the server's MaxRangeDays). */
export const MAX_RANGE_DAYS = 731;

export function isRangePreset(value: unknown): value is RangePreset {
  return typeof value === 'string' && (RANGE_PRESETS as readonly string[]).includes(value);
}

function parts(iso: string): [number, number, number] {
  const [year, month, day] = iso.split('-').map(Number);
  return [year!, month!, day!];
}

const fromUtc = (date: Date): string => date.toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const [year, month, day] = parts(iso);
  return fromUtc(new Date(Date.UTC(year, month - 1, day + days)));
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function endOfMonth(iso: string): string {
  const [year, month] = parts(iso);
  return fromUtc(new Date(Date.UTC(year, month, 0)));
}

/** Whole days from `from` to `to` (0 for the same day). */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** A preset's first and last day, given the business's today. A week is the last seven days. */
export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'week':
      return { from: addDays(today, -6), to: today };
    case 'month':
      return { from: startOfMonth(today), to: today };
    case 'lastMonth': {
      const start = startOfMonth(addDays(startOfMonth(today), -1));
      return { from: start, to: endOfMonth(start) };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** The preset a pair of dates is, today — so a remembered custom range still reads "This month". */
export function presetOf(from: string, to: string, today: string): RangePreset | null {
  return (
    RANGE_PRESETS.find((preset) => {
      const range = presetRange(preset, today);
      return range.from === from && range.to === to;
    }) ?? null
  );
}
