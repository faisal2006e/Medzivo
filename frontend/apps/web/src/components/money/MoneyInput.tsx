import React from 'react';
import { Big } from 'big.js';
import { Input } from '@/components/ui/Input';
import { useFormat } from '@/utils/format';
import { formatDecimal, parseMoneyInput, toBig, toDecimalString } from '@/utils/money';
import { useDecimalText } from './useDecimalText';

export interface MoneyInputProps {
  /** A canonical decimal string ("1250.50"), or '' for empty. */
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  id?: string;
  name?: string;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  /** Places always shown; the currency's by default. */
  decimals?: number;
  /**
   * Places kept. A unit cost may be finer than the currency — money is
   * `decimal(18,4)` on the server (docs/03 §1) — so a price field keeps up to
   * four and shows only as many as it has. Defaults to `decimals`.
   */
  maxDecimals?: number;
  /** A negative amount may be typed (a correction). Off, the minus key does nothing. */
  allowNegative?: boolean;
  /** The currency symbol inside the field; off in a table whose header names the currency. */
  showSymbol?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  'aria-label'?: string;
  className?: string;
}

/**
 * An amount, typed as text and held as a decimal STRING — never a JS number.
 *
 * While focused, what was typed stays exactly as typed; on blur it is parsed
 * (the business's decimal separator accepted, its thousands separator
 * ignored), rounded half away from zero with big.js to the places kept, and
 * shown grouped. The value handed out is always canonical: "1250.50". A
 * negative amount where none is allowed is kept as typed for validation to
 * reject — an amount never changes sign behind the user's back.
 */
export const MoneyInput = React.forwardRef<HTMLInputElement, MoneyInputProps>(function MoneyInput(
  {
    value,
    onChange,
    onBlur,
    decimals,
    maxDecimals,
    allowNegative = false,
    showSymbol = true,
    onKeyDown,
    className = '',
    ...rest
  },
  ref,
) {
  const format = useFormat();
  const currency = format.settings.currency;
  const shownPlaces = decimals ?? currency.decimals;
  const keptPlaces = Math.max(maxDecimals ?? shownPlaces, shownPlaces);

  const field = useDecimalText({
    value,
    onChange,
    displayKey: `${currency.thousandsSeparator}|${currency.decimalSeparator}|${shownPlaces}|${keptPlaces}`,
    parse: (text) => {
      const parsed = parseMoneyInput(text, currency);
      return parsed === null ? null : toDecimalString(parsed, keptPlaces);
    },
    display: (canonical) => {
      const big = toBig(canonical);
      if (!big) return '';
      const kept = big.round(keptPlaces, Big.roundHalfUp);
      const actual = (kept.toFixed().split('.')[1] ?? '').length;
      return formatDecimal(kept, {
        decimals: Math.max(shownPlaces, Math.min(actual, keptPlaces)),
        thousandsSeparator: currency.thousandsSeparator,
        decimalSeparator: currency.decimalSeparator,
      });
    },
  });

  const symbol = showSymbol ? currency.symbol || currency.code : '';

  return (
    <Input
      {...rest}
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      value={field.text}
      onChange={field.setText}
      onFocus={field.onFocus}
      onBlur={() => {
        field.onBlur();
        onBlur?.();
      }}
      onKeyDown={(event) => {
        if (event.key === '-' && !allowNegative) event.preventDefault();
        if (event.key === 'Enter') field.commit();
        onKeyDown?.(event);
      }}
      className={`text-end tabular-nums ${className}`}
      {...(!symbol
        ? {}
        : currency.symbolPosition === 'after'
          ? { suffix: symbol }
          : { prefix: symbol })}
    />
  );
});
