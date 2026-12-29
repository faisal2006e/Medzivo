import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { idOrNull } from '@/components/form';
import { DOCTOR_LOOKUP, PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import type { EncounterDto, StartEncounterRequest } from '@/types/api';

/** A visit without an appointment. */
export function StartEncounterDialog({ patientId = null, onClose }: { patientId?: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const fields = useMemo<FieldSpec[]>(
    () => [
      ...(patientId === null ? [{ name: 'patientId', label: t('fields.patient'), kind: 'select' as const, required: true, source: PATIENT_LOOKUP }] : []),
      { name: 'doctorId', label: t('fields.doctor'), kind: 'select', required: true, source: DOCTOR_LOOKUP },
      ...branch.field,
    ],
    [branch, patientId, t],
  );
  return (
    <FieldsDialog
      title={t('encounters.start')}
      description={t('encounters.startHint')}
      submitLabel={t('encounters.start')}
      fields={fields}
      values={{
        patientId: patientId === null ? '' : String(patientId),
        doctorId: String(user?.doctor?.id ?? ''),
        branchId: branch.initial,
      }}
      onClose={onClose}
      onSubmit={async (values) => {
        const body: StartEncounterRequest = {
          patientId: Number(values.patientId),
          doctorId: idOrNull(values.doctorId),
          branchId: idOrNull(values.branchId),
          appointmentId: null,
        };
        const encounter = await apiPost<EncounterDto>(API.ENCOUNTERS.LIST, body);
        void invalidate();
        onClose();
        navigate(routePath('encounterView', { id: encounter.id }));
      }}
    />
  );
}
