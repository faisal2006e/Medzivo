import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CURRENCY,
  addDecimals,
  formatDecimal,
  formatMoney,
  parseMoneyInput,
  toBig,
  toDecimalString,
} from './money';

describe('money utilities', () => {
  it('parses decimal strings and rejects anything else', () => {
    expect(toBig('125.50')?.toString()).toBe('125.5');
    expect(toBig(' -0.25 ')?.toString()).toBe('-0.25');
    expect(toBig('1e3')?.toString()).toBe('1000');
    expect(toBig('12abc')).toBeNull();
    expect(toBig('')).toBeNull();
    expect(toBig(Number.NaN)).toBeNull();
  });

  it('adds without floating-point error', () => {
    expect(addDecimals('0.1', '0.2')).toBe('0.3');
    expect(addDecimals('19.99', '0.01', null)).toBe('20');
  });

  it('normalises to the wire format with half-up rounding', () => {
    expect(toDecimalString('2.345', 2)).toBe('2.35');
    expect(toDecimalString('-2.345', 2)).toBe('-2.35');
    expect(toDecimalString('7', 2)).toBe('7.00');
  });

  it('groups thousands and never prints a negative zero', () => {
    expect(
      formatDecimal('1234567.891', { decimals: 2, thousandsSeparator: ',', decimalSeparator: '.' }),
    ).toBe('1,234,567.89');
    expect(
      formatDecimal('-0.001', { decimals: 2, thousandsSeparator: ',', decimalSeparator: '.' }),
    ).toBe('0.00');
    expect(
      formatDecimal('999', { decimals: 0, thousandsSeparator: ' ', decimalSeparator: ',' }),
    ).toBe('999');
  });

  it('formats money with the default (UK) settings', () => {
    expect(formatMoney('1500')).toBe('£1,500.00');
    expect(formatMoney('1500', DEFAULT_CURRENCY, { showSymbol: false })).toBe('1,500.00');
    expect(formatMoney(null)).toBe('');
  });

  it('reads typed amounts in the business separators', () => {
    expect(parseMoneyInput('1,250.5')).toBe('1250.5');
    expect(parseMoneyInput('£99')).toBe('99');
    const euro = {
      ...DEFAULT_CURRENCY,
      symbol: '€',
      thousandsSeparator: '.',
      decimalSeparator: ',',
    };
    expect(parseMoneyInput('1.250,75', euro)).toBe('1250.75');
    expect(parseMoneyInput('abc', euro)).toBeNull();
  });
});
