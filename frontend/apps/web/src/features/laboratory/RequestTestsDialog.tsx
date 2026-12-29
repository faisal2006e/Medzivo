import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { blankToNull, idOrNull } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { DOCTOR_LOOKUP, LAB_TEST_LOOKUP, PATIENT_LOOKUP, useBranchField } from '@/features/clinical/branches';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { clinicInstant } from '@/features/clinical/time';
import { useAuth } from '@/hooks/useAuth';
import type { LabOrderDto, RequestLabRequest } from '@/types/api';
import { useFormat } from '@/utils/format';

export function RequestTestsDialog({
  patientId = null,
  encounterId = null,
  onClose,
  onSaved,
}: {
  patientId?: number | null;
  encounterId?: number | null;
  onClose: () => void;
  onSaved?: (order: LabOrderDto) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const { user } = useAuth();
  const invalidate = useInvalidateClinical();
  const branch = useBranchField();
  const fields = useMemo<FieldSpec[]>(() => {
    const laboratory: FieldSpec = { name: 'laboratory', label: t('labOrders.laboratory'), hint: t('labOrders.laboratoryHint'), max: 200 };
    const asked: FieldSpec[] =
      encounterId === null
        ? [{ name: 'doctorId', label: t('fields.doctor'), kind: 'select', required: true, source: DOCTOR_LOOKUP }, ...branch.field]
        : [];
    // Two to a line: the other laboratory fills the doctor's line when there is no branch to choose,
    // so the date and its time are always beside each other.
    const fills = asked.length % 2 === 1;
    return [
      ...(patientId === null ? [{ name: 'patientId', label: t('fields.patient'), kind: 'select' as const, required: true, source: PATIENT_LOOKUP, wide: true }] : []),
      { name: 'testIds', label: t('labOrders.tests'), kind: 'selects', required: true, source: LAB_TEST_LOOKUP, wide: true },
      { name: 'isUrgent', label: t('labOrders.urgent'), kind: 'check', wide: true },
      ...asked,
      ...(fills ? [laboratory] : []),
      { name: 'scheduledFor', label: t('labOrders.scheduledFor'), hint: t('labOrders.scheduledHint'), kind: 'date' },
      { name: 'scheduledTime', label: t('appointments.time'), kind: 'time', required: true, when: (values) => Boolean(values.scheduledFor) },
      { name: 'notes', label: t('labOrders.notes'), kind: 'long', max: 2000, wide: true },
      ...(fills ? [] : [laboratory]),
    ];
  }, [branch, encounterId, patientId, t]);
  return (
    <FieldsDialog
      wide
      title={t('labOrders.new')}
      submitLabel={t('labOrders.request')}
      fields={fields}
      values={{
        patientId: patientId === null ? '' : String(patientId),
        testIds: [] as string[],
        doctorId: String(user?.doctor?.id ?? ''),
        branchId: branch.initial,
        laboratory: '',
        scheduledFor: '',
        scheduledTime: '09:00',
        notes: '',
        isUrgent: false,
      }}
      onClose={onClose}
      onSubmit={async (values) => {
        const body: RequestLabRequest = {
          patientId: Number(values.patientId),
          doctorId: idOrNull(values.doctorId),
          branchId: idOrNull(values.branchId),
          encounterId,
          laboratory: blankToNull(values.laboratory),
          isUrgent: values.isUrgent,
          notes: blankToNull(values.notes),
          scheduledFor: values.scheduledFor
            ? clinicInstant(values.scheduledFor, values.scheduledTime, format.settings.timeZone)
            : null,
          testIds: values.testIds.map(Number),
        };
        const order = await apiPost<LabOrderDto>(API.LAB_ORDERS.LIST, body);
        toast.success(t('labOrders.requested', { number: order.number }));
        void invalidate();
        onSaved?.(order);
        onClose();
      }}
    />
  );
}
