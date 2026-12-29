import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { API } from '@/api/endpoints';
import { codeColumn, dateColumn, dateTimeColumn, numberColumn, recordColumn, statusColumn, textColumn } from '@/components/grid/columns';
import { PRESCRIPTION_STATUSES, statusSet } from '@/features/clinical/statuses';
import { routePath } from '@/routes/access';

interface PrescriptionRow {
  id: number;
}

const REQUIRED_FIELDS = ['id', 'status'];
const pathOf = (row: PrescriptionRow) => routePath('prescriptionView', { id: row.id });

/** In the register the patient leads; on their own page the prescription does. */
export function usePrescriptionGrid({ withPatient }: { withPatient: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const columns = useMemo(
    () => [
      withPatient
        ? recordColumn<PrescriptionRow>('patientName', t('fields.patient'), 200, pathOf)
        : recordColumn<PrescriptionRow>('number', t('fields.number'), 125, pathOf),
      dateColumn('issuedOn', t('prescriptions.issuedOn'), 115),
      statusColumn('status', t('common.status'), statusSet('prescriptions.statuses', PRESCRIPTION_STATUSES), 125),
      numberColumn('medicines', t('prescriptions.medicines'), 110),
      textColumn('doctorName', t('fields.doctor'), 180),
      ...(withPatient ? [codeColumn('number', t('fields.number'), 125)] : []),
      dateTimeColumn('signedAt', t('clinical.signedAt'), 170),
      ...(withPatient ? [codeColumn('patientCode', t('fields.recordNumber'), 115, { visible: false })] : []),
    ],
    [t, withPatient],
  );
  return {
    gridId: 'prescriptions',
    apiUrl: API.PRESCRIPTIONS.LIST,
    columns,
    requiredFields: REQUIRED_FIELDS,
    exportFilename: 'prescriptions',
    onOpen: (row: PrescriptionRow) => navigate(pathOf(row)),
  };
}
