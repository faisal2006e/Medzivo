import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { applyFormatSettings } from '@/utils/format';
import { DEFAULT_CURRENCY, type CurrencyFormat } from '@/utils/money';
import { CurrencyDisplay } from './CurrencyDisplay';

function setCurrency(currency: Partial<CurrencyFormat>) {
  act(() => applyFormatSettings({ currency: { ...DEFAULT_CURRENCY, ...currency } }));
}

describe('CurrencyDisplay', () => {
  afterEach(() => {
    act(() => applyFormatSettings(null));
  });

  it('formats a decimal string with the settings symbol, separators and decimals', () => {
    setCurrency({
      symbol: 'Rs',
      decimals: 2,
      symbolPosition: 'before',
      thousandsSeparator: ',',
      decimalSeparator: '.',
    });
    render(<CurrencyDisplay value="1234567.5" />);
    expect(screen.getByText('Rs 1,234,567.50')).toBeInTheDocument();
  });

  it('puts the sign before the symbol for a negative amount', () => {
    setCurrency({ symbol: 'Rs' });
    render(<CurrencyDisplay value="-1250.4" toneNegative />);
    const amount = screen.getByText('-Rs 1,250.40');
    expect(amount).toHaveClass('text-strike-700');
  });

  it('writes the symbol after the figure when configured, with European separators', () => {
    setCurrency({
      symbol: '€',
      symbolPosition: 'after',
      thousandsSeparator: '.',
      decimalSeparator: ',',
      decimals: 2,
    });
    render(<CurrencyDisplay value="-98765.432" />);
    expect(screen.getByText('-98.765,43 €')).toBeInTheDocument();
  });

  it('does not space a one-character symbol written before the figure', () => {
    setCurrency({ symbol: '$', symbolPosition: 'before' });
    render(<CurrencyDisplay value="0.5" />);
    expect(screen.getByText('$0.50')).toBeInTheDocument();
  });

  it('rounds half away from zero with big.js, never through a float', () => {
    setCurrency({ symbol: 'Rs', decimals: 2 });
    // 1.005 is 1.00499999… as a double; as a decimal string it rounds up.
    render(<CurrencyDisplay value="1.005" />);
    expect(screen.getByText('Rs 1.01')).toBeInTheDocument();
  });

  it('honours zero-decimal currencies and a decimals override', () => {
    setCurrency({ code: 'JPY', symbol: '¥', decimals: 0 });
    const { rerender } = render(<CurrencyDisplay value="1500.6" />);
    expect(screen.getByText('¥1,501')).toBeInTheDocument();
    rerender(<CurrencyDisplay value="1500.6" decimals={2} showSymbol={false} />);
    expect(screen.getByText('1,500.60')).toBeInTheDocument();
  });

  it('shows the fallback for a missing or unparseable value', () => {
    setCurrency({});
    const { rerender } = render(<CurrencyDisplay value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
    rerender(<CurrencyDisplay value="12abc" fallback="n/a" />);
    expect(screen.getByText('n/a')).toBeInTheDocument();
  });
});
