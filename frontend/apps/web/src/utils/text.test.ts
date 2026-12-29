import { describe, expect, it } from 'vitest';
import { initials } from './text';

describe('initials', () => {
  it('takes the first and the last name', () => {
    expect(initials('Ayesha Khan')).toBe('AK');
    expect(initials('Muhammad Ali Raza')).toBe('MR');
    expect(initials('admin')).toBe('A');
    expect(initials('  ')).toBe('?');
  });

  it('leaves out what stands before a name', () => {
    expect(initials('Dr. Sara Khan')).toBe('SK');
    expect(initials('Prof. Dr. Sara Khan')).toBe('SK');
    expect(initials('Dr. Hamid')).toBe('H');
    expect(initials('Dr.')).toBe('D');
  });
});
