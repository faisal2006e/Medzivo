import type { VitalSetDto } from '@/types/api';

/** What each reading is measured in. Pain is a mark out of ten, so its scale is its unit. */
export const UNITS = {
  systolic: 'mmHg',
  diastolic: 'mmHg',
  pulse: '/min',
  temperatureC: '°C',
  respiratoryRate: '/min',
  spo2: '%',
  weightKg: 'kg',
  heightCm: 'cm',
  bmi: 'kg/m²',
  glucoseMgDl: 'mg/dL',
  painScore: '/10',
} as const;

export type Reading = keyof typeof UNITS;

/** Blood pressure as it is spoken: "135/82". */
export function pressure(set: Pick<VitalSetDto, 'systolic' | 'diastolic'>): string {
  return set.systolic == null && set.diastolic == null
    ? ''
    : `${set.systolic ?? '?'}/${set.diastolic ?? '?'}`;
}

/** A figure as it was measured, without the zeros a decimal column adds: 36.80 is 36.8. */
export function figure(value: string | number | null): string {
  return value === null ? '' : String(Number(value));
}
