import { useFormat } from '@/utils/format';
import type { DecimalInput } from '@/utils/money';
import { quantitySign } from '@/utils/quantity';

export interface QuantityProps {
  /** A decimal string from the API ("24.000"). */
  value: DecimalInput;
  /** The unit symbol after the figure ("pc", "kg"). */
  unit?: string | null;
  /** A movement: "+5" in the mark tone, "-2" in the strike tone. */
  signed?: boolean;
  /** Colour a negative figure (stock that went below zero) in the strike tone. */
  toneNegative?: boolean;
  fallback?: string;
  className?: string;
}

/**
 * A stock quantity for reading: the business's separators, up to three places,
 * trailing zeros dropped, the unit after it — "1,250 pc", "2.5 kg". Tabular
 * figures, so a column of them lines up.
 */
export function Quantity({
  value,
  unit,
  signed = false,
  toneNegative = false,
  fallback = '—',
  className = '',
}: QuantityProps) {
  const format = useFormat();
  const text = format.quantity(value);
  if (!text) return <span className={className}>{fallback}</span>;
  const sign = quantitySign(value);
  const figure = signed && sign === 1 ? `+${text}` : text;
  const tone =
    signed && sign === 1
      ? 'text-mark-700'
      : (signed || toneNegative) && sign === -1
        ? 'text-strike-700'
        : '';
  return (
    <span className={`whitespace-nowrap tabular-nums ${tone} ${className}`}>
      {figure}
      {unit ? <span className="ms-1 text-graphite-500">{unit}</span> : null}
    </span>
  );
}
