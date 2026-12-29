import type { ComponentType, KeyboardEvent } from 'react';
import { tryGetGridAdapters } from './GridAdapterProvider';

/**
 * How the grid writes a date, a time and a number.
 *
 * <para>
 * The grid came from BackOffice-Web formatting everything with the BROWSER's
 * locale — `toLocaleDateString()` — which in a clinic means the back-office PC
 * bought abroad shows a different date format from the computer next to it. The
 * host decides instead: it passes a formatter built from the clinic's own
 * settings (currency, date format), and the grid, the footer and every export
 * format use it.
 * </para>
 * <para>
 * Without a host formatter the grid behaves exactly as it always did, so
 * nothing about the port's own tests changes.
 * </para>
 */
export interface GridFormat {
  /** A calendar date — an ISO `YYYY-MM-DD` or a timestamp — in the host's format. */
  date(value: unknown): string;
  /** An instant, as a date and a time on the host's clock. */
  dateTime(value: unknown): string;
  time(value: unknown): string;
  number(value: number, options?: { decimals?: number }): string;
  /** An amount of money in the host's currency. */
  money?(value: number): string;
  /**
   * The host's date pattern in `DD/MM/YYYY` tokens, and the first day of its
   * week — for date pickers the packages draw themselves (the export modal).
   */
  datePattern?: string;
  weekStartsOn?: number;
}

/** The props a host date input receives; `value` and `onChange` are ISO `YYYY-MM-DD`. */
export interface GridDateInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export type GridDateInput = ComponentType<GridDateInputProps>;

function asDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Exactly the ported behaviour, for a host that supplies no formatter. */
const browserFormat: GridFormat = {
  date: (value) => asDate(value)?.toLocaleDateString() ?? String(value ?? ''),
  dateTime: (value) => asDate(value)?.toLocaleString() ?? String(value ?? ''),
  time: (value) => asDate(value)?.toLocaleTimeString() ?? String(value ?? ''),
  number: (value, options) =>
    options?.decimals === undefined
      ? value.toLocaleString()
      : value.toLocaleString(undefined, {
          minimumFractionDigits: options.decimals,
          maximumFractionDigits: options.decimals,
        }),
};

/** The formatter in force: the host's if it gave one, the browser's otherwise. */
export function gridFormat(): GridFormat {
  return tryGetGridAdapters()?.format ?? browserFormat;
}
