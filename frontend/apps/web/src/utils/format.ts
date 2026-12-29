import { useSyncExternalStore } from 'react';
import type { MeSettingsDto, RegionalSettingsDto } from '@/types/auth';
import {
  currencyFormatFor,
  DEFAULT_CURRENCY,
  formatDecimal,
  formatMoney,
  toBig,
  type CurrencyFormat,
  type DecimalInput,
} from './money';
import { formatQuantity } from './quantity';

/**
 * How this business writes dates, times, numbers and money.
 *
 * Every screen formats through here — never `toLocaleDateString()`, which
 * writes whatever the BROWSER's locale says (the `mm/dd/yyyy` a clinic owner sees
 * on a laptop bought abroad). Ported from the NSS regional formatter.
 *
 * Two rules the port keeps:
 *  - a calendar date (`yyyy-MM-dd`, a BusinessDate) is a DATE, not an instant:
 *    no time zone may move it to the day before;
 *  - an instant (`2026-09-13T08:15:00.000Z`) is shown on the BUSINESS's clock
 *    when its time zone is a valid IANA id, else on the browser's.
 */

export interface FormatSettings {
  /** Interface language — month and weekday names. */
  locale: string;
  /** The business time zone. Windows ids (which the server also accepts) fall back to the browser's zone. */
  timeZone: string | null;
  /** Tokens: `YYYY`, `MM`, `DD`, `D`, `MMM`, `MMMM`. */
  dateFormat: string;
  timeFormat: '12h' | '24h';
  /** 0 = Sunday … 6 = Saturday. */
  weekStartsOn: number;
  weekendDays: number[];
  /** How money (and, through its separators, every number) is written — see `currencyFormatFor`. */
  currency: CurrencyFormat;
}

/** The server's RegionalSettings defaults: the United Kingdom. */
export const DEFAULT_REGIONAL: RegionalSettingsDto = {
  locale: 'en',
  country: 'GB',
  timeZone: 'Europe/London',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  weekStartsOn: 1,
  weekendDays: [0, 6],
  numberFormat: 'intl',
  currency: 'GBP',
  currencyDecimals: 2,
  currencyDisplay: 'symbol',
  phoneCode: '+44',
};

/** The United Kingdom's, until the session supplies the business's own (the server's defaults too). */
export const DEFAULT_FORMAT_SETTINGS: FormatSettings = {
  locale: 'en',
  timeZone: 'Europe/London',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  weekStartsOn: 1,
  weekendDays: [0, 6],
  currency: DEFAULT_CURRENCY,
};

/** Month and weekday NAMES follow the interface language; digits stay Latin, the calendar Gregorian. */
const LANGUAGE_TAGS: Record<string, string> = {
  en: 'en-GB-u-ca-gregory-nu-latn',
  ur: 'ur-PK-u-ca-gregory-nu-latn',
  ar: 'ar-AE-u-ca-gregory-nu-latn',
};

export interface Formatter {
  readonly settings: FormatSettings;
  /** `DD/MM/YYYY` — also the placeholder a date input shows. */
  readonly datePattern: string;
  /** A calendar date or an instant, in the business's date format. */
  date(value: unknown): string;
  /** "Sunday, 13 September 2026". */
  longDate(value: unknown): string;
  /** "13 Sep" — tight spaces where the year is obvious. */
  shortDate(value: unknown): string;
  /** An instant: date and time on the business's clock. */
  dateTime(value: unknown): string;
  time(value: unknown): string;
  /** `2026-09` → "September 2026". */
  month(value: string | null | undefined): string;
  number(value: DecimalInput, options?: { decimals?: number }): string;
  /** A stock quantity: grouped, up to three places, trailing zeros dropped ("1,250", "2.5"). */
  quantity(value: DecimalInput): string;
  /** An amount in the business currency, from a decimal string. */
  money(value: DecimalInput): string;
  /** Today on the business's calendar, `yyyy-MM-dd`. */
  today(): string;
  /** An instant reduced to the business's calendar day. */
  dayOf(value: unknown): string | null;
  monthNames(style?: 'long' | 'short'): string[];
  /** Seven names, Sunday first — index with `getUTCDay()`. */
  weekdayNames(style?: 'long' | 'short' | 'narrow'): string[];
  isWeekend(day: number): boolean;
  /** Typed text in the business's format (or ISO) → `yyyy-MM-dd`, or null when it is not a real date. */
  parseDate(text: string): string | null;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** The zone if Intl knows it (IANA ids); Intl throws a RangeError for anything else. */
function validZone(zone: string | null): string | undefined {
  if (!zone) return undefined;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).resolvedOptions().timeZone
      ? zone
      : undefined;
  } catch {
    return undefined;
  }
}

export function createFormatter(overrides?: Partial<FormatSettings> | null): Formatter {
  const settings: FormatSettings = { ...DEFAULT_FORMAT_SETTINGS, ...overrides };
  const language = LANGUAGE_TAGS[settings.locale] ?? LANGUAGE_TAGS.en!;
  const monthFirst = settings.dateFormat.startsWith('M');
  const zone = validZone(settings.timeZone);

  const dayFormatter = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(zone ? { timeZone: zone } : {}),
  });

  const timeFormatter = new Intl.DateTimeFormat(language, {
    // A 24-hour clock reads 01:30; a 12-hour one, 1:30 am.
    hour: settings.timeFormat === '24h' ? '2-digit' : 'numeric',
    minute: '2-digit',
    hour12: settings.timeFormat !== '24h',
    ...(zone ? { timeZone: zone } : {}),
  });

  const months = {
    long: Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(
        Date.UTC(2020, index, 1),
      ),
    ),
    short: Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' }).format(
        Date.UTC(2020, index, 1),
      ),
    ),
  };

  // 2023-01-01 was a Sunday.
  const weekdays = (style: 'long' | 'short' | 'narrow') =>
    Array.from({ length: 7 }, (_, index) =>
      new Intl.DateTimeFormat(language, { weekday: style, timeZone: 'UTC' }).format(
        Date.UTC(2023, 0, 1 + index),
      ),
    );

  /** Any accepted input → `[year, month, day]` on the BUSINESS's calendar. */
  const toParts = (value: unknown): [number, number, number] | null => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string') {
      const iso = ISO_DATE.exec(value.slice(0, 10));
      // A bare date is a calendar date: no time zone may move it.
      if (iso && value.length === 10) return [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    }
    const instant = value instanceof Date ? value : new Date(value as string | number);
    if (Number.isNaN(instant.getTime())) return null;
    const [year, month, day] = dayFormatter.format(instant).split('-').map(Number);
    return [year!, month!, day!];
  };

  const writeDate = ([year, month, day]: [number, number, number], pattern = settings.dateFormat) =>
    pattern.replace(/YYYY|MMMM|MMM|MM|DD|D/g, (token) => {
      switch (token) {
        case 'YYYY':
          return String(year);
        case 'MMMM':
          return months.long[month - 1]!;
        case 'MMM':
          return months.short[month - 1]!;
        case 'MM':
          return pad(month);
        case 'DD':
          return pad(day);
        default:
          return String(day);
      }
    });

  const decimalFormat = (decimals: number) => ({
    decimals,
    thousandsSeparator: settings.currency.thousandsSeparator,
    decimalSeparator: settings.currency.decimalSeparator,
    ...(settings.currency.grouping ? { grouping: settings.currency.grouping } : {}),
  });

  const formatter: Formatter = {
    settings,
    datePattern: settings.dateFormat,

    date(value) {
      const parts = toParts(value);
      return parts ? writeDate(parts) : '';
    },

    longDate(value) {
      const parts = toParts(value);
      if (!parts) return '';
      const weekday =
        weekdays('long')[new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay()];
      return `${weekday}, ${writeDate(parts, monthFirst ? 'MMMM D, YYYY' : 'D MMMM YYYY')}`;
    },

    shortDate(value) {
      const parts = toParts(value);
      return parts ? writeDate(parts, monthFirst ? 'MMM D' : 'D MMM') : '';
    },

    dateTime(value) {
      const parts = toParts(value);
      if (!parts) return '';
      // A bare date has no time to show.
      if (typeof value === 'string' && value.length === 10) return writeDate(parts);
      return `${writeDate(parts)}, ${formatter.time(value)}`;
    },

    time(value) {
      if (value === null || value === undefined || value === '') return '';
      const instant = value instanceof Date ? value : new Date(value as string | number);
      return Number.isNaN(instant.getTime()) ? '' : timeFormatter.format(instant);
    },

    month(value) {
      if (!value) return '';
      const [year, month] = value.split('-').map(Number);
      if (!year || !month || month < 1 || month > 12) return value;
      return `${months.long[month - 1]} ${year}`;
    },

    number(value, options) {
      const big = toBig(value);
      if (!big) return '';
      if (options?.decimals !== undefined)
        return formatDecimal(big, decimalFormat(options.decimals));
      // Up to two places, trailing zeros dropped: "3", "2.5", "1.25".
      const places = (big.round(2).toFixed().split('.')[1] ?? '').length;
      return formatDecimal(big, decimalFormat(places));
    },

    quantity(value) {
      return formatQuantity(value, settings.currency);
    },

    money(value) {
      return formatMoney(value, settings.currency);
    },

    today() {
      return dayFormatter.format(new Date());
    },

    dayOf(value) {
      const parts = toParts(value);
      return parts ? `${parts[0]}-${pad(parts[1])}-${pad(parts[2])}` : null;
    },

    monthNames(style = 'long') {
      return [...months[style]];
    },

    weekdayNames(style = 'short') {
      return weekdays(style);
    },

    isWeekend(day) {
      return settings.weekendDays.includes(day);
    },

    parseDate(text) {
      const input = text.trim();
      if (!input) return null;

      const valid = (year: number, month: number, day: number) =>
        year >= 1900 &&
        year <= 2200 &&
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= daysInMonth(year, month)
          ? `${year}-${pad(month)}-${pad(day)}`
          : null;

      const iso = ISO_DATE.exec(input);
      if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));

      // A worded format: find the month by name, in this language or English.
      if (/MMM/.test(settings.dateFormat)) {
        const lower = input.toLowerCase();
        const names = [...months.long, ...months.short].map((name) => name.toLowerCase());
        let month = -1;
        names.forEach((name, index) => {
          if (month < 0 && lower.includes(name)) month = index % 12;
        });
        const numbers = input.match(/\d+/g)?.map(Number) ?? [];
        const year = numbers.find((n) => n > 31);
        const day = numbers.find((n) => n !== year);
        return month >= 0 && year && day ? valid(year, month + 1, day) : null;
      }

      const numbers = input.match(/\d+/g)?.map(Number) ?? [];
      if (numbers.length !== 3) return null;
      const order = settings.dateFormat.startsWith('YYYY')
        ? [0, 1, 2]
        : settings.dateFormat.startsWith('M')
          ? [2, 0, 1]
          : [2, 1, 0];
      let year = numbers[order[0]!]!;
      const month = numbers[order[1]!]!;
      const day = numbers[order[2]!]!;
      if (year < 100) year += 2000;
      return valid(year, month, day);
    },
  };

  return formatter;
}

/** The business's regional settings, as the formatter's. */
export function formatSettingsFromRegional(
  regional: RegionalSettingsDto | null | undefined,
): Partial<FormatSettings> {
  if (!regional) return {};
  return {
    locale: regional.locale,
    timeZone: regional.timeZone,
    dateFormat: regional.dateFormat,
    timeFormat: regional.timeFormat,
    weekStartsOn: regional.weekStartsOn,
    weekendDays: regional.weekendDays,
    currency: currencyFormatFor(regional),
  };
}

/** The session's settings, as the formatter's. */
export function formatSettingsFromMe(
  settings: MeSettingsDto | null | undefined,
): Partial<FormatSettings> {
  return formatSettingsFromRegional(settings?.regional);
}

/* ── The current formatter, as an external store ─────────────────────────── */

let current = createFormatter();
const listeners = new Set<() => void>();

/**
 * Installs the business's settings. Called by the session when it knows them —
 * on every refresh, too, so unchanged settings change nothing: the formatter
 * keeps its identity, and nothing that depends on it re-renders or refetches.
 */
export function applyFormatSettings(settings: Partial<FormatSettings> | null | undefined): void {
  const next = createFormatter(settings);
  if (JSON.stringify(next.settings) === JSON.stringify(current.settings)) return;
  current = next;
  listeners.forEach((listener) => listener());
}

/** The formatter in force, for code outside React (grid adapters, column renderers). */
export function fmt(): Formatter {
  return current;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The formatter in force; re-renders when the business changes its settings. */
export function useFormat(): Formatter {
  return useSyncExternalStore(subscribe, fmt, fmt);
}
