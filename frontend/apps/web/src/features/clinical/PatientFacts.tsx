import { useTranslation } from 'react-i18next';
import { usePatient } from '@/features/patients/api';
import { useFormat } from '@/utils/format';
import { ageText } from './time';

/** Record number, age, gender and blood group: what tells two patients of one name apart. */
export function PatientFacts({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { data } = usePatient(patientId);
  if (!data) return null;
  return (
    <>
      {[
        data.code,
        ageText(t, data.dateOfBirth, format.today()),
        t(`patients.genders.${data.gender}`),
        data.bloodGroup,
      ]
        .filter(Boolean)
        .join(' · ')}
    </>
  );
}
