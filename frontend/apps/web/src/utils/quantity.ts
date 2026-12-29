import { Big } from 'big.js';
import {
  DEFAULT_CURRENCY,
  formatDecimal,
  toBig,
  type CurrencyFormat,
  type DecimalInput,
} from './money';

/**
 * Quantities, as decimal strings end to end — the promise money keeps, kept
 * for stock too.
 *
 * The server stores them as `decimal(18,3)` (docs/03 §1): three places, enough
 * for the grams of a kilogram-priced item. A unit declares whether it may be
 * fractional at all (BR-16). Nothing here rounds a fractional quantity to a
 * whole one behind anyone's back: "1.5" boxes is reported, never turned into
 * 2 — or, worse, into 15 by a swallowed keystroke.
 */
export const QUANTITY_DECIMALS = 3;

/** How the business writes numbers; quantities share the currency's separators and grouping. */
export type NumberSeparators = Pick<
  CurrencyFormat,
  'thousandsSeparator' | 'decimalSeparator' | 'grouping'
>;

/**
 * Typed text → a canonical decimal string ("1250.5"), or null when it is not a
 * number. The business's decimal separator is accepted and its thousands
 * separator ignored, as for money.
 */
export function parseNumberInput(
  text: string,
  separators: NumberSeparators = DEFAULT_CURRENCY,
): string | null {
  // `\s` covers the no-break space a formatted figure may carry.
  let input = text.trim().replace(/\s/g, '');
  if (!input) return null;
  const { thousandsSeparator: group, decimalSeparator: point } = separators;
  if (group && group !== point) input = input.split(group).join('');
  if (point && point !== '.') input = input.split(point).join('.');
  const big = toBig(input);
  return big ? plain(big) : null;
}

/**
 * Rounded half away from zero to `decimals` places, in plain notation without
 * trailing zeros — the wire form: "2.5", "-2", "0.125".
 */
export function toQuantityString(value: DecimalInput, decimals = QUANTITY_DECIMALS): string {
  const big = toBig(value);
  return big ? plain(big.round(decimals, Big.roundHalfUp)) : '';
}

/** True for 3, "3.000" and "-2"; false for "1.5" and for anything that is not a number. */
export function isWholeQuantity(value: DecimalInput): boolean {
  const big = toBig(value);
  return big !== null && big.mod(1).eq(0);
}

/**
 * A quantity for reading: grouped, up to three places, trailing zeros dropped —
 * "1,250", "2.5", "0.125". Blank for anything that is not a number.
 */
export function formatQuantity(
  value: DecimalInput,
  separators: NumberSeparators = DEFAULT_CURRENCY,
  decimals = QUANTITY_DECIMALS,
): string {
  const big = toBig(value);
  if (!big) return '';
  const rounded = big.round(decimals, Big.roundHalfUp);
  const places = (plain(rounded).split('.')[1] ?? '').length;
  return formatDecimal(rounded, {
    decimals: places,
    thousandsSeparator: separators.thousandsSeparator,
    decimalSeparator: separators.decimalSeparator,
    ...(separators.grouping ? { grouping: separators.grouping } : {}),
  });
}

/** Σ of the given quantities as a plain string; blanks count as zero. */
export function sumQuantities(...values: DecimalInput[]): string {
  return plain(values.reduce<Big>((sum, value) => sum.plus(toBig(value) ?? 0), new Big(0)));
}

/** `a − b` as a plain string, or '' when either is not a number. */
export function subtractQuantities(a: DecimalInput, b: DecimalInput): string {
  const left = toBig(a);
  const right = toBig(b);
  return left && right ? plain(left.minus(right)) : '';
}

/** −1, 0 or 1 by sign; null for anything that is not a number. */
export function quantitySign(value: DecimalInput): -1 | 0 | 1 | null {
  const big = toBig(value);
  if (!big) return null;
  return big.eq(0) ? 0 : big.lt(0) ? -1 : 1;
}

/** Plain notation, and never "-0". */
function plain(big: Big): string {
  return big.eq(0) ? '0' : big.toFixed();
}
