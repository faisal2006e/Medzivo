import { toBig } from '@/utils/money';
import type { ClinicDto } from './types';

/**
 * The portal's view of manual billing (docs/20 §7) — the server's rules, mirrored so a dialog can
 * say what a payment will do before it is recorded. The server decides.
 */

function parse(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const next = parse(date);
  next.setUTCDate(next.getUTCDate() + days);
  return iso(next);
}

/** Months on, the day clamped to the month's end — as .NET's DateOnly.AddMonths does (31 Jan + 1 → 28 Feb). */
export function addMonths(date: string, months: number): string {
  const start = parse(date);
  const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return iso(target);
}

/**
 * Paid-until after a payment of `months`: from the day after the last paid day, else after the
 * trial, else from the payment's date (Clinic.PaidUntilAfter).
 */
export function paidUntilAfter(
  clinic: Pick<ClinicDto, 'paidUntil' | 'trialEndsAt'>,
  paidOn: string,
  months: number,
): string {
  const start = clinic.paidUntil
    ? addDays(clinic.paidUntil, 1)
    : clinic.trialEndsAt
      ? addDays(clinic.trialEndsAt, 1)
      : paidOn;
  return addDays(addMonths(start, months), -1);
}

/** The plan's price for `months`, as a decimal string with two places. */
export function priceFor(monthlyPrice: string, months: number): string {
  const price = toBig(monthlyPrice);
  return price ? price.times(months).toFixed(2) : '';
}
