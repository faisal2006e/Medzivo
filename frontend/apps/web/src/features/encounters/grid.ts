import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { API } from '@/api/endpoints';
import { codeColumn, dateColumn, dateTimeColumn, recordColumn, statusColumn, textColumn } from '@/components/grid/columns';
import { ENCOUNTER_STATUSES, statusSet } from '@/features/clinical/statuses';
import { routePath } from '@/routes/access';

interface EncounterRow {
  id: number;
}

const REQUIRED_FIELDS = ['id', 'status'];
const pathOf = (row: EncounterRow) => routePath('encounterView', { id: row.id });

/** In the register the patient leads; on their own page the visit does. */
export function useEncounterGrid({ withPatient }: { withPatient: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const columns = useMemo(
    () => [
      withPatient
        ? recordColumn<EncounterRow>('patientName', t('fields.patient'), 180, pathOf)
        : recordColumn<EncounterRow>('number', t('fields.number'), 125, pathOf),
      dateColumn('visitDate', t('encounters.visitDate'), 115),
      statusColumn('status', t('common.status'), statusSet('encounters.statuses', ENCOUNTER_STATUSES), 150),
      textColumn('chiefComplaint', t('encounters.sections.chiefComplaint'), 190),
      textColumn('primaryDiagnosis', t('encounters.primaryDiagnosis'), 185),
      textColumn('doctorName', t('fields.doctor'), 155),
      ...(withPatient ? [codeColumn('number', t('fields.number'), 125)] : []),
      ...(withPatient ? [codeColumn('patientCode', t('fields.recordNumber'), 115, { visible: false })] : []),
      dateTimeColumn('startedAt', t('encounters.startedAt'), 170, { visible: false }),
      dateTimeColumn('signedAt', t('clinical.signedAt'), 170, { visible: false }),
      dateColumn('followUpOn', t('encounters.followUpOn'), 125, { visible: false }),
      textColumn('branchName', t('fields.branch'), 140, { visible: false }),
    ],
    [t, withPatient],
  );
  return {
    gridId: 'encounters',
    apiUrl: API.ENCOUNTERS.LIST,
    columns,
    requiredFields: REQUIRED_FIELDS,
    exportFilename: 'consultations',
    onOpen: (row: EncounterRow) => navigate(pathOf(row)),
  };
}
