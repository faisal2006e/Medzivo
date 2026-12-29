import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull, idOrNull } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import type { RecordVitalsRequest, VitalSetDto } from '@/types/api';
import { UNITS } from './readings';

/** The readings a nurse takes, in the order they are taken, with the widest figures the server accepts. */
const READINGS = [
  { name: 'systolic', whole: true, range: [30, 320] },
  { name: 'diastolic', whole: true, range: [10, 220] },
  { name: 'pulse', whole: true, range: [10, 350] },
  { name: 'temperatureC', whole: false, range: [20, 46] },
  { name: 'respiratoryRate', whole: true, range: [1, 120] },
  { name: 'spo2', whole: true, range: [20, 100] },
  { name: 'glucoseMgDl', whole: false, range: [5, 2000] },
  { name: 'weightKg', whole: false, range: [0.2, 500] },
  { name: 'heightCm', whole: false, range: [20, 280] },
  { name: 'painScore', whole: true, range: [0, 10] },
] as const;

/** Vital signs. BMI is worked out by the server from the weight and the height; nothing is diagnosed. */
export function RecordVitalsDialog({
  patientId,
  encounterId = null,
  onClose,
  onSaved,
}: {
  /** Null on the vitals list, where the patient is chosen first. */
  patientId: number | null;
  encounterId?: number | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const fields = useMemo<FieldSpec[]>(
    () => [
      ...(patientId === null
        ? [
            {
              name: 'patientId',
              label: t('fields.patient'),
              kind: 'select' as const,
              required: true,
              source: PATIENT_LOOKUP,
              wide: true,
            },
          ]
        : []),
      ...(encounterId === null ? branch.field : []),
      ...READINGS.map(
        (reading): FieldSpec => ({
          name: reading.name,
          label: t(`vitals.readings.${reading.name}`),
          kind: reading.whole ? 'whole' : 'decimal',
          range: reading.range,
          unit: UNITS[reading.name],
          ...(reading.name === 'systolic' ? { pair: t('vitals.bloodPressure') } : {}),
          ...(reading.name === 'diastolic' ? { beside: 'systolic' } : {}),
        }),
      ),
      { name: 'notes', label: t('fields.notes'), kind: 'long', rows: 2, max: 1000, wide: true },
    ],
    [branch, encounterId, patientId, t],
  );

  return (
    <FieldsDialog
      title={t('vitals.record')}
      description={t('vitals.recordHint')}
      wide
      cols={3}
      fields={fields}
      values={{
        patientId: patientId === null ? '' : String(patientId),
        branchId: branch.initial,
        systolic: '',
        diastolic: '',
        pulse: '',
        temperatureC: '',
        respiratoryRate: '',
        spo2: '',
        weightKg: '',
        heightCm: '',
        glucoseMgDl: '',
        painScore: '',
        notes: '',
      }}
      onClose={onClose}
      onSubmit={async (values) => {
        const body: RecordVitalsRequest = {
          patientId: Number(values.patientId),
          encounterId,
          branchId: idOrNull(values.branchId),
          measuredAt: null,
          systolic: idOrNull(values.systolic),
          diastolic: idOrNull(values.diastolic),
          pulse: idOrNull(values.pulse),
          temperatureC: blankToNull(values.temperatureC),
          respiratoryRate: idOrNull(values.respiratoryRate),
          spo2: idOrNull(values.spo2),
          weightKg: blankToNull(values.weightKg),
          heightCm: blankToNull(values.heightCm),
          glucoseMgDl: blankToNull(values.glucoseMgDl),
          painScore: idOrNull(values.painScore),
          notes: blankToNull(values.notes),
        };
        await apiPost<VitalSetDto[]>(API.VITALS.LIST, body);
        toast.success(t('vitals.recorded'));
        void invalidate();
        onSaved?.();
        onClose();
      }}
    />
  );
}
