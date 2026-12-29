import { describe, expect, it } from 'vitest';
import type { DiagnosisLine } from '@/types/api';
import { addDiagnosis, mainFirst, makeMain, removeDiagnosis } from './diagnoses';

const written = (...names: string[]) =>
  names.reduce<DiagnosisLine[]>((lines, name) => addDiagnosis(lines, { name }), []);
const mainOf = (lines: DiagnosisLine[]) => lines.filter((line) => line.isPrimary).map((line) => line.name);

describe('the main diagnosis', () => {
  it('is the first one written, until another is made it', () => {
    const lines = written('Bronchitis', 'Asthma', 'Anaemia');
    expect(mainOf(lines)).toEqual(['Bronchitis']);
    expect(mainOf(makeMain(lines, 2))).toEqual(['Anaemia']);
  });

  it('stands first, and the order they are saved in does not change', () => {
    const lines = makeMain(written('Bronchitis', 'Asthma', 'Anaemia'), 1);
    expect(mainFirst(lines).map(({ line, index }) => [line.name, index])).toEqual([
      ['Asthma', 1],
      ['Bronchitis', 0],
      ['Anaemia', 2],
    ]);
    expect(lines.map((line) => line.name)).toEqual(['Bronchitis', 'Asthma', 'Anaemia']);
  });

  it('passes to the next when it is removed, and stays when another is', () => {
    const lines = written('Bronchitis', 'Asthma', 'Anaemia');
    expect(mainOf(removeDiagnosis(lines, 0))).toEqual(['Asthma']);
    expect(mainOf(removeDiagnosis(lines, 1))).toEqual(['Bronchitis']);
    expect(removeDiagnosis(written('Bronchitis'), 0)).toEqual([]);
  });
});
