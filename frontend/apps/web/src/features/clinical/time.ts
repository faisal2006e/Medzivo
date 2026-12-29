import type { TFunction } from 'i18next';

/** How far the zone's clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(instant: number, zone: string | undefined): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(zone ? { timeZone: zone } : {}),
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

function known(zone: string | null): string | undefined {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/** A day and a time on the clinic's clock (`2026-09-14`, `09:30`) as the instant it is, in ISO. */
export function clinicInstant(date: string, time: string, timeZone: string | null): string {
  const zone = known(timeZone);
  const wall = Date.parse(`${date}T${time}:00Z`);
  // Once for the offset, once more in case that offset moved it across a clock change.
  const first = wall - offsetAt(wall, zone);
  return new Date(wall - offsetAt(first, zone)).toISOString();
}

/** An instant as the day and the time on the clinic's clock, for a form. */
export function clinicDateTime(
  iso: string,
  timeZone: string | null,
): { date: string; time: string } {
  const instant = Date.parse(iso);
  const wall = new Date(instant + offsetAt(instant, known(timeZone))).toISOString();
  return { date: wall.slice(0, 10), time: wall.slice(11, 16) };
}

/** An age in words: years, and months or days for the very young. */
export function ageText(t: TFunction, bornOn: string | null, today: string): string {
  if (!bornOn) return t('clinical.ageUnknown');
  const [by, bm, bd] = bornOn.split('-').map(Number) as [number, number, number];
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  if (months >= 24) return t('clinical.ageYears', { count: Math.floor(months / 12) });
  if (months >= 1) return t('clinical.ageMonths', { count: months });
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(bornOn)) / 86_400_000));
  return t('clinical.ageDays', { count: days });
}
