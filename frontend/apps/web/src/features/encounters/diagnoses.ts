import type { DiagnosisLine } from '@/types/api';

/** The diagnoses as they are read: the main one first, the others as they were written. Their places in the list stay. */
export function mainFirst(lines: readonly DiagnosisLine[]): { line: DiagnosisLine; index: number }[] {
  return lines
    .map((line, index) => ({ line, index }))
    .toSorted((a, b) => Number(b.line.isPrimary) - Number(a.line.isPrimary));
}

/** There is one main diagnosis: the new one takes it over from the old one. */
export function makeMain(lines: readonly DiagnosisLine[], index: number): DiagnosisLine[] {
  return lines.map((line, at) =>
    line.isPrimary === (at === index) ? line : { ...line, isPrimary: at === index },
  );
}

/** The first one written is the main one, until another is made it. */
export function addDiagnosis(lines: readonly DiagnosisLine[], line: Partial<DiagnosisLine>): DiagnosisLine[] {
  return [
    ...lines,
    { diagnosisId: null, code: null, name: '', isPrimary: lines.length === 0, isConfirmed: false, notes: null, ...line },
  ];
}

/** When the main one goes, the next takes its place: a visit is never left without one by accident. */
export function removeDiagnosis(lines: readonly DiagnosisLine[], index: number): DiagnosisLine[] {
  const left = lines.filter((_, at) => at !== index);
  return lines[index]?.isPrimary && left.length > 0 ? makeMain(left, 0) : left;
}
