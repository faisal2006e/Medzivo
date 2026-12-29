import { describe, expect, it } from 'vitest';
import { toSelectOption } from './lookup';

describe('toSelectOption', () => {
  it('writes the dates in a hint the way the clinic does', () => {
    const option = toSelectOption({
      value: '1',
      label: 'Ayesha Malik',
      badge: 'MR-000001',
      hint: '1988-04-12 · +92 321 5550010',
      disabled: false,
    });
    expect(option.hint).toBe('12/04/1988 · +92 321 5550010');
  });
});
