import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull, idOrNull } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { DOCTOR_LOOKUP, PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { useAuth } from '@/hooks/useAuth';
import type { FollowUpDto, PlanFollowUpRequest } from '@/types/api';
import { useFormat } from '@/utils/format';

/** A follow-up and its care plan: when to come back, what to aim for, what to do meanwhile (spec §10). */
export function FollowUpDialog({
  followUp = null,
  patientId = null,
  encounterId = null,
  dueOn = '',
  onClose,
  onSaved,
}: {
  followUp?: FollowUpDto | null;
  patientId?: number | null;
  encounterId?: number | null;
  dueOn?: string;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const { user } = useAuth();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const about = followUp?.patientId ?? patientId;
  const visit = followUp?.encounterId ?? encounterId;
  const fields = useMemo<FieldSpec[]>(
    () => [
      ...(about === null ? [{ name: 'patientId', label: t('fields.patient'), kind: 'select' as const, required: true, source: PATIENT_LOOKUP }] : []),
      // From a visit, it is that visit's doctor and branch.
      ...(visit === null
        ? [{ name: 'doctorId', label: t('fields.doctor'), kind: 'select' as const, required: true, source: DOCTOR_LOOKUP }, ...branch.field]
        : []),
      { name: 'dueOn', label: t('followUps.dueOn'), kind: 'date', required: true },
      { name: 'goals', label: t('followUps.goals'), hint: t('followUps.goalsHint'), kind: 'long', max: 4000, wide: true },
      { name: 'instructions', label: t('followUps.instructions'), hint: t('followUps.instructionsHint'), kind: 'long', max: 4000, wide: true },
    ],
    [about, branch, t, visit],
  );
  return (
    <FieldsDialog
      wide
      title={t(followUp ? 'followUps.edit' : 'followUps.plan')}
      editing={Boolean(followUp)}
      fields={fields}
      values={{
        patientId: about === null ? '' : String(about),
        doctorId: String(followUp?.doctorId ?? user?.doctor?.id ?? ''),
        branchId: followUp ? String(followUp.branchId) : branch.initial,
        dueOn: followUp?.dueOn ?? dueOn,
        goals: followUp?.goals ?? '',
        instructions: followUp?.instructions ?? '',
      }}
      onClose={onClose}
      onSubmit={async (values) => {
        const body: PlanFollowUpRequest = {
          patientId: Number(values.patientId),
          doctorId: idOrNull(values.doctorId),
          branchId: idOrNull(values.branchId),
          encounterId: visit,
          dueOn: values.dueOn,
          goals: blankToNull(values.goals),
          instructions: blankToNull(values.instructions),
        };
        const saved = followUp
          ? await apiPut<FollowUpDto>(API.FOLLOW_UPS.DETAIL(followUp.id), body)
          : await apiPost<FollowUpDto>(API.FOLLOW_UPS.LIST, body);
        toast.success(t('followUps.saved', { date: format.date(saved.dueOn) }));
        void invalidate();
        onSaved?.();
        onClose();
      }}
    />
  );
}
