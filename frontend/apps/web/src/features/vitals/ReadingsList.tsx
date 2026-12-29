import { useTranslation } from 'react-i18next';
import type { VitalSetDto } from '@/types/api';
import { figure, pressure, UNITS, type Reading } from './readings';

const SHOWN = [
  'pulse',
  'temperatureC',
  'spo2',
  'respiratoryRate',
  'weightKg',
  'heightCm',
  'bmi',
  'glucoseMgDl',
  'painScore',
] as const satisfies readonly Reading[];

/** One set of readings for a narrow column: only what was measured, the figures under one another. */
export function ReadingsList({ set }: { set: VitalSetDto }) {
  const { t } = useTranslation();
  const rows = [
    { key: 'pressure', label: t('vitals.bloodPressure'), value: pressure(set), unit: UNITS.systolic as string },
    ...SHOWN.map((key) => ({ key, label: t(`vitals.readings.${key}`), value: figure(set[key]), unit: UNITS[key] as string })),
  ].filter((row) => row.value !== '');
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto_3rem] gap-x-1.5 gap-y-1 text-sm">
      {rows.map((row) => (
        <div key={row.key} className="col-span-full grid grid-cols-subgrid">
          <dt className="text-graphite-600">{row.label}</dt>
          <dd className="col-span-2 grid grid-cols-subgrid">
            <span className="text-end font-medium text-ink">{row.value}</span>
            <span className="text-xs leading-5 text-graphite-500">{row.unit}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
