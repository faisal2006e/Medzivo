import { useFormat } from '@/utils/format';
import { formatMoney, toBig, type DecimalInput } from '@/utils/money';

export interface CurrencyDisplayProps {
  /** A decimal string from the API ("1250.50"); numbers are accepted but never needed. */
  value: DecimalInput;
  /** Override the currency's decimals — a unit price shown finer than the currency, say. */
  decimals?: number;
  /** Hide the symbol, for a column whose header already names the currency. */
  showSymbol?: boolean;
  /** Colour negative amounts (refunds, credit balances) in the strike tone. */
  toneNegative?: boolean;
  /** Shown for a missing or unparseable value. */
  fallback?: string;
  className?: string;
}

/**
 * An amount in the business's currency — symbol, position, decimals and
 * separators from settings (`/me`), arithmetic in big.js, never a float.
 * Tabular figures so a column of amounts lines up as it updates.
 */
export function CurrencyDisplay({
  value,
  decimals,
  showSymbol = true,
  toneNegative = false,
  fallback = '—',
  className = '',
}: CurrencyDisplayProps) {
  const format = useFormat();
  const big = toBig(value);
  if (!big) return <span className={className}>{fallback}</span>;
  const text = formatMoney(big, format.settings.currency, {
    showSymbol,
    ...(decimals === undefined ? {} : { decimals }),
  });
  const negative = toneNegative && text.startsWith('-');
  return (
    <span
      className={`whitespace-nowrap tabular-nums ${negative ? 'text-strike-700' : ''} ${className}`}
    >
      {text}
    </span>
  );
}

/** The short name docs/05 uses for the same component. */
export const Money = CurrencyDisplay;
