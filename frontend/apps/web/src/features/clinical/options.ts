import type { SelectOption } from '@/types/lookup';
import { translateKey } from '@/i18n';
import type {
  AllergyCategory,
  AllergySeverity,
  ClinicalTemplateKind,
  ConsentType,
  DocumentAccess,
  DocumentType,
  Gender,
  HistoryKind,
  LetterKind,
  MealTiming,
} from '@/types/api';

/* The closed sets of the record, in the order a person reads them. Their words live in clinical.json. */
export const GENDERS: readonly Gender[] = ['female', 'male', 'other', 'unknown'];
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export const ALLERGY_CATEGORIES: readonly AllergyCategory[] = ['drug', 'food', 'environment', 'other'];
export const ALLERGY_SEVERITIES: readonly AllergySeverity[] = ['mild', 'moderate', 'severe'];
export const HISTORY_KINDS: readonly HistoryKind[] = [
  'medical',
  'surgical',
  'family',
  'medication',
  'immunization',
  'social',
];
export const CONSENT_TYPES: readonly ConsentType[] = [
  'treatment',
  'dataProcessing',
  'portalAccess',
  'informationSharing',
  'procedure',
];
export const DOCUMENT_TYPES: readonly DocumentType[] = [
  'medicalReport',
  'labReport',
  'xRay',
  'ultrasound',
  'imaging',
  'referral',
  'discharge',
  'consent',
  'other',
];
export const DOCUMENT_ACCESS: readonly DocumentAccess[] = ['clinical', 'restricted'];
export const LETTER_KINDS: readonly LetterKind[] = ['referral', 'general'];
export const MEAL_TIMINGS: readonly MealTiming[] = [
  'any',
  'beforeMeal',
  'withMeal',
  'afterMeal',
  'emptyStomach',
];
export const TEMPLATE_KINDS: readonly ClinicalTemplateKind[] = [
  'consultation',
  'followUp',
  'nursing',
  'procedure',
];

/** `choices('patients.genders', GENDERS)` → the options of a dropdown, in words. */
export function choices(words: string, values: readonly string[]): SelectOption[] {
  return values.map((value) => ({ value, label: translateKey(`${words}.${value}`) }));
}

/** `{ value: words }` of a closed set, for a grid column. */
export function labels(words: string, values: readonly string[]): Record<string, string> {
  return Object.fromEntries(values.map((value) => [value, translateKey(`${words}.${value}`)]));
}
