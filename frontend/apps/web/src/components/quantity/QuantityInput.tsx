import React from 'react';
import { useDecimalText } from '@/components/money/useDecimalText';
import { Input } from '@/components/ui/Input';
import { useFormat } from '@/utils/format';
import {
  formatQuantity,
  isWholeQuantity,
  parseNumberInput,
  QUANTITY_DECIMALS,
  toQuantityString,
} from '@/utils/quantity';

export interface QuantityInputProps {
  /** A canonical decimal string ("2.5", "-2"), or '' for empty. */
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /**
   * BR-16: false when the unit counts whole items (pc, box). A fraction is
   * KEPT and flagged — the field turns invalid and the form says why — never
   * rounded away or trimmed to a different number.
   */
  allowDecimals?: boolean;
  /** A signed quantity (an adjustment). Off, the minus key does nothing. */
  allowNegative?: boolean;
  /** The unit symbol at the end of the field ("pc", "kg", "%"). */
  unit?: string;
  /** Places kept: three for a quantity (decimal(18,3)); four for a rate (decimal(9,4)). */
  decimals?: number;
  id?: string;
  name?: string;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  'aria-label'?: string;
  className?: string;
}

/**
 * A stock quantity, typed as text and held as a decimal STRING — the
 * `decimal(18,3)` the server stores, never a JS float.
 *
 * Behaves like the money input: what was typed stays as typed while focused;
 * on blur (or Enter) it is parsed with the business's separators, rounded half
 * away from zero to three places, handed out canonical ("1250.5") and shown
 * grouped ("1,250.5").
 */
export const QuantityInput = React.forwardRef<HTMLInputElement, QuantityInputProps>(
  function QuantityInput(
    {
      value,
      onChange,
      onBlur,
      allowDecimals = true,
      allowNegative = false,
      unit,
      decimals = QUANTITY_DECIMALS,
      onKeyDown,
      className = '',
      'aria-invalid': ariaInvalid,
      ...rest
    },
    ref,
  ) {
    const format = useFormat();
    const separators = format.settings.currency;

    const field = useDecimalText({
      value,
      onChange,
      displayKey: `${separators.thousandsSeparator}|${separators.decimalSeparator}|${decimals}`,
      parse: (text) => {
        const parsed = parseNumberInput(text, separators);
        return parsed === null ? null : toQuantityString(parsed, decimals);
      },
      display: (canonical) => formatQuantity(canonical, separators, decimals),
    });

    // A fraction on a whole-number unit is wrong whatever else the form says.
    const fractionOnWholeUnit = !allowDecimals && value !== '' && !isWholeQuantity(value);

    return (
      <Input
        {...rest}
        ref={ref}
        inputMode={allowDecimals ? 'decimal' : 'numeric'}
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
        aria-invalid={ariaInvalid || fractionOnWholeUnit || undefined}
        className={`text-end tabular-nums ${className}`}
        {...(unit ? { suffix: unit } : {})}
      />
    );
  },
);
