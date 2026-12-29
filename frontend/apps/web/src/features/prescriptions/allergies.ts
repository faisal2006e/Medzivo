import type { AllergyDto, PrescriptionLine } from '@/types/api';

/**
 * The allergies a medicine calls to mind while it is being written, by the server's own rule
 * (`AllergyCheck`): a word of one name is in the other. It is only there to say it early, beside the
 * medicine. The server checks again when the prescription is signed, and that is the check that counts.
 */
const COMMON = new Set(['acid', 'sodium', 'potassium', 'calcium', 'tablet', 'syrup', 'drugs', 'with', 'and']);

const wordsOf = (text: string | null) =>
  (text ?? '')
    .toLowerCase()
    .split(/[ +/,()-]+/)
    .filter((word) => word.length > 3 && !COMMON.has(word));

const alike = (a: string, b: string) =>
  a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)));

const matches = (substance: string, medicine: string | null) => {
  const names = wordsOf(medicine);
  return wordsOf(substance).some((word) => names.some((name) => alike(word, name)));
};

export function allergiesTo(
  line: Pick<PrescriptionLine, 'medicineName' | 'genericName'>,
  allergies: readonly AllergyDto[],
): AllergyDto[] {
  return allergies.filter(
    (allergy) =>
      allergy.isActive &&
      (allergy.category === 'drug' || allergy.category === 'other') &&
      (matches(allergy.substance, line.medicineName) || matches(allergy.substance, line.genericName)),
  );
}
