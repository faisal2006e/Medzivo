import { Big } from 'big.js';
import type { NumberFormatStyle, RegionalSettingsDto } from '@/types/auth';

/**
 * Money, as decimal strings end to end.
 *
 * The API sends every `decimal` as a string ("125.50") precisely so no amount
 * ever passes through a binary float; this module keeps that promise on the
 * client. Everything goes through big.js — `0.1 + 0.2` is not a question a computer
 * gets to answer wrongly.
 */

export type DecimalInput = string | number | Big | null | undefined;

export type CurrencySymbolPosition = 'before' | 'after';

/**
 * How money is written: derived from the business's regional settings by
 * {@link currencyFormatFor} — the same signs and placement the server's
 * RegionalFormatter uses, so a hint the server writes reads like the screen.
 */
export interface CurrencyFormat {
  code: string;
  symbol: string;
  decimals: number;
  symbolPosition: CurrencySymbolPosition;
  thousandsSeparator: string;
  decimalSeparator: string;
  /** `southAsian` groups lakhs and crores: 12,34,567. */
  grouping?: 'standard' | 'southAsian';
}

/** The United Kingdom's, until the session supplies the business's own. */
export const DEFAULT_CURRENCY: CurrencyFormat = {
  code: 'GBP',
  symbol: '£',
  decimals: 2,
  symbolPosition: 'before',
  thousandsSeparator: ',',
  decimalSeparator: '.',
  grouping: 'standard',
};

/** Currency signs, exactly as the server writes them. Anything else is shown by its code. */
const CURRENCY_SIGNS: Record<string, string> = {
  GBP: '£',
  EUR: '€',
  USD: '$',
  CAD: '$',
  AUD: '$',
  NZD: '$',
  SGD: '$',
  JPY: '¥',
  CNY: '¥',
  INR: '₹',
  PKR: 'Rs',
  LKR: 'Rs',
  BDT: '৳',
  NGN: '₦',
  TRY: '₺',
  PLN: 'zł',
  ZAR: 'R',
  KES: 'KSh',
  MYR: 'RM',
  CHF: 'CHF',
  SEK: 'kr',
  NOK: 'kr',
  DKK: 'kr',
};

/** Thousands and decimal separators of each number format ("spaced" uses a narrow no-break space). */
export const NUMBER_SEPARATORS: Record<NumberFormatStyle, { group: string; point: string }> = {
  intl: { group: ',', point: '.' },
  southAsian: { group: ',', point: '.' },
  european: { group: '.', point: ',' },
  spaced: { group: '\u202F', point: ',' },
  swiss: { group: '’', point: '.' },
};

/** The sign a currency is written with: "£", or its code when it has none or when the code is chosen. */
export function currencySign(code: string, display: 'symbol' | 'code' = 'symbol'): string {
  return display === 'code' ? code : (CURRENCY_SIGNS[code] ?? code);
}

/** How money is written for these regional settings. Continental formats put the sign after the amount. */
export function currencyFormatFor(
  regional: Pick<
    RegionalSettingsDto,
    'currency' | 'currencyDecimals' | 'currencyDisplay' | 'numberFormat'
  >,
): CurrencyFormat {
  const separators = NUMBER_SEPARATORS[regional.numberFormat] ?? NUMBER_SEPARATORS.intl;
  return {
    code: regional.currency,
    symbol: currencySign(regional.currency, regional.currencyDisplay),
    decimals: regional.currencyDecimals,
    symbolPosition:
      regional.numberFormat === 'european' || regional.numberFormat === 'spaced'
        ? 'after'
        : 'before',
    thousandsSeparator: separators.group,
    decimalSeparator: separators.point,
    grouping: regional.numberFormat === 'southAsian' ? 'southAsian' : 'standard',
  };
}

const DECIMAL_PATTERN = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/** Between sign and figure: a no-break space, so "CHF" never ends a line without its amount. */
export const NBSP = '\u00A0';

/** A decimal string (or number, or Big) as a Big — or null for blank / not a number. */
export function toBig(value: DecimalInput): Big | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? new Big(value) : null;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!DECIMAL_PATTERN.test(text)) return null;
  try {
    return new Big(text);
  } catch {
    return null;
  }
}

export function isDecimalString(value: string): boolean {
  return toBig(value) !== null;
}

/** Rounds half away from zero to `decimals` places and returns the canonical wire string ("1234.50"). */
export function toDecimalString(value: DecimalInput, decimals: number): string {
  const big = toBig(value);
  return big ? big.toFixed(clampDecimals(decimals), Big.roundHalfUp) : '';
}

export function addDecimals(...values: DecimalInput[]): string {
  return values.reduce<Big>((sum, value) => sum.plus(toBig(value) ?? 0), new Big(0)).toString();
}

export interface DecimalFormat {
  decimals: number;
  thousandsSeparator: string;
  decimalSeparator: string;
  grouping?: 'standard' | 'southAsian';
}

/** "1234567.5" → "1,234,567.50" with the given separators. No symbol. */
export function formatDecimal(value: DecimalInput, format: DecimalFormat): string {
  const big = toBig(value);
  if (!big) return '';
  const decimals = clampDecimals(format.decimals);
  const rounded = big.round(decimals, Big.roundHalfUp);
  const negative = rounded.lt(0);
  const [whole = '0', fraction = ''] = rounded.abs().toFixed(decimals).split('.');
  const grouped =
    format.grouping === 'southAsian'
      ? groupSouthAsian(whole, format.thousandsSeparator)
      : groupThousands(whole, format.thousandsSeparator);
  const body = fraction ? `${grouped}${format.decimalSeparator}${fraction}` : grouped;
  return negative ? `-${body}` : body;
}

/**
 * An amount in the business's currency: symbol, position, decimals and
 * separators all from settings.
 *
 * Negative amounts put the sign before the symbol (`-£1,250.00`,
 * `-1.250,00 €`). A symbol of letters ("Rs", "AED") is spaced from the figure;
 * a one-character sign before the amount ("$", "€", "₨") is not.
 */
export function formatMoney(
  value: DecimalInput,
  currency: CurrencyFormat = DEFAULT_CURRENCY,
  options: { showSymbol?: boolean; decimals?: number } = {},
): string {
  const big = toBig(value);
  if (!big) return '';
  const decimals = options.decimals ?? currency.decimals;
  const number = formatDecimal(big, {
    decimals,
    thousandsSeparator: currency.thousandsSeparator,
    decimalSeparator: currency.decimalSeparator,
    ...(currency.grouping ? { grouping: currency.grouping } : {}),
  });
  const negative = number.startsWith('-');
  const magnitude = negative ? number.slice(1) : number;
  const symbol = options.showSymbol === false ? '' : currency.symbol || currency.code;
  if (!symbol) return number;

  const sign = negative ? '-' : '';
  if (currency.symbolPosition === 'after') return `${sign}${magnitude}${NBSP}${symbol}`;
  const gap = [...symbol].length === 1 && !/\p{L}/u.test(symbol) ? '' : NBSP;
  return `${sign}${symbol}${gap}${magnitude}`;
}

/** {@link formatMoney}, leaving the decimals off a round amount: "Rs 7,500", but "Rs 7,500.50". */
export function formatWholeMoney(value: DecimalInput, currency: CurrencyFormat): string {
  const big = toBig(value);
  return formatMoney(value, currency, big?.mod(1).eq(0) ? { decimals: 0 } : {});
}

/**
 * What a person typed into a money field, as a canonical decimal string — or
 * null when it is not a number. Accepts the business's decimal separator and
 * ignores its thousands separator, so "1,250.5" and (for a comma-decimal
 * business) "1.250,5" both read as 1250.5.
 */
export function parseMoneyInput(
  text: string,
  currency: CurrencyFormat = DEFAULT_CURRENCY,
): string | null {
  // `\s` covers the no-break space a formatted amount carries.
  let input = text.trim().replace(/\s/g, '');
  if (!input) return null;
  if (currency.symbol) input = input.split(currency.symbol).join('');
  if (currency.thousandsSeparator && currency.thousandsSeparator !== currency.decimalSeparator) {
    input = input.split(currency.thousandsSeparator).join('');
  }
  if (currency.decimalSeparator && currency.decimalSeparator !== '.') {
    input = input.split(currency.decimalSeparator).join('.');
  }
  const big = toBig(input);
  return big ? big.toString() : null;
}

/** Lakh and crore grouping: the last three digits, then pairs (12,34,567). */
function groupSouthAsian(whole: string, separator: string): string {
  if (!separator || whole.length <= 3) return whole;
  const rest = whole.slice(0, -3);
  const pairs: string[] = [];
  for (let end = rest.length; end > 0; end -= 2)
    pairs.unshift(rest.slice(Math.max(0, end - 2), end));
  return [...pairs, whole.slice(-3)].join(separator);
}

function groupThousands(whole: string, separator: string): string {
  if (!separator || whole.length <= 3) return whole;
  const out: string[] = [];
  for (let end = whole.length; end > 0; end -= 3)
    out.unshift(whole.slice(Math.max(0, end - 3), end));
  return out.join(separator);
}

function clampDecimals(decimals: number): number {
  return Number.isInteger(decimals) ? Math.min(Math.max(decimals, 0), 8) : 2;
}
