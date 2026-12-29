import { describe, expect, it } from 'vitest';
import {
  formatQuantity,
  isWholeQuantity,
  parseNumberInput,
  quantitySign,
  subtractQuantities,
  sumQuantities,
  toQuantityString,
} from './quantity';

const COMMA_DECIMAL = { thousandsSeparator: '.', decimalSeparator: ',' };

describe('quantities as decimal strings', () => {
  it('parses what people type, with the business separators, never through a float', () => {
    expect(parseNumberInput('1,250.5')).toBe('1250.5');
    expect(parseNumberInput(' 0.1 ')).toBe('0.1');
    expect(parseNumberInput('1.250,5', COMMA_DECIMAL)).toBe('1250.5');
    expect(parseNumberInput('-2')).toBe('-2');
    expect(parseNumberInput('abc')).toBeNull();
    expect(parseNumberInput('')).toBeNull();
  });

  it('rounds half away from zero to three places and drops trailing zeros', () => {
    expect(toQuantityString('2.3456')).toBe('2.346');
    expect(toQuantityString('-2.3455')).toBe('-2.346');
    expect(toQuantityString('24.000')).toBe('24');
    expect(toQuantityString('0.1000')).toBe('0.1');
    expect(toQuantityString('-0')).toBe('0');
    expect(toQuantityString('17.12345', 4)).toBe('17.1235');
  });

  it('knows a whole quantity from a fraction', () => {
    expect(isWholeQuantity('3.000')).toBe(true);
    expect(isWholeQuantity('-2')).toBe(true);
    expect(isWholeQuantity('1.5')).toBe(false);
    expect(isWholeQuantity('x')).toBe(false);
  });

  it('formats for reading: grouped, up to three places', () => {
    expect(formatQuantity('1250.000')).toBe('1,250');
    expect(formatQuantity('2.50')).toBe('2.5');
    expect(formatQuantity('0.125')).toBe('0.125');
    expect(formatQuantity('1234.5', COMMA_DECIMAL)).toBe('1.234,5');
    expect(formatQuantity(null)).toBe('');
  });

  it('adds and subtracts exactly', () => {
    expect(sumQuantities('0.1', '0.2')).toBe('0.3');
    expect(subtractQuantities('24', '26.5')).toBe('-2.5');
    expect(quantitySign('-0.001')).toBe(-1);
    expect(quantitySign('0')).toBe(0);
  });
});
