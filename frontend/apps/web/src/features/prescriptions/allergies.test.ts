import { describe, expect, it } from 'vitest';
import type { AllergyDto } from '@/types/api';
import { allergiesTo } from './allergies';

const allergy = (substance: string, over: Partial<AllergyDto> = {}): AllergyDto => ({
  id: 1,
  substance,
  category: 'drug',
  severity: 'severe',
  reaction: null,
  notedOn: null,
  isActive: true,
  ...over,
});
const found = (substance: string, medicineName: string, genericName: string | null = null) =>
  allergiesTo({ medicineName, genericName }, [allergy(substance)]).length > 0;

describe('allergiesTo', () => {
  it('finds a substance in the name of the medicine or in its generic name', () => {
    expect(found('Amoxicillin', 'Amoxicillin + clavulanic acid')).toBe(true);
    expect(found('amoxicillin', 'Augmentin', 'Amoxicillin/clavulanate')).toBe(true);
    expect(found('penicillins', 'Penicillin V')).toBe(true);
  });

  it('is not misled by the words every medicine has', () => {
    expect(found('Folic acid', 'Mefenamic acid')).toBe(false);
    expect(found('Amoxicillin', 'Paracetamol', 'Acetaminophen')).toBe(false);
  });

  it('leaves out what is past, and what is not a medicine', () => {
    const line = { medicineName: 'Amoxicillin', genericName: null };
    expect(allergiesTo(line, [allergy('Amoxicillin', { isActive: false })])).toEqual([]);
    expect(allergiesTo(line, [allergy('Amoxicillin', { category: 'food' })])).toEqual([]);
  });
});
