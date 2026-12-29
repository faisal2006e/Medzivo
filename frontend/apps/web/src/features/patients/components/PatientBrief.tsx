import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PhoneLink } from '@/components/ui/PhoneLink';
import { AllergyStrip } from '@/features/clinical/AllergyStrip';
import { Avatar } from '@/features/clinical/Avatar';
import { ageText } from '@/features/clinical/time';
import { routePath } from '@/routes/access';
import { useFormat } from '@/utils/format';
import { usePatient } from '../api';

/** The number the desk calls, ready to be tapped; said outright when nobody has written one down. */
export function PatientPhone({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const { data } = usePatient(patientId);
  // Its line is kept while it loads, and stays empty if it cannot be read: "none" would not be true.
  if (!data) return <span className="block min-h-5" />;
  return data.phone ? (
    <PhoneLink number={data.phone} className="text-base font-medium text-pen-700" />
  ) : (
    <span className="block min-h-5">{t('patients.noPhone')}</span>
  );
}

/**
 * Who a drawer named after a patient is about: the photo, what tells two people of one name apart,
 * the way to the record, and what they must not be given.
 */
export function PatientBrief({ patientId, name }: { patientId: number; name: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { data } = usePatient(patientId);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Avatar name={name} url={data?.photoUrl ?? null} size={40} />
        <div className="min-w-0 text-sm">
          <p className="min-h-5 text-graphite-600">
            {data
              ? [data.code, ageText(t, data.dateOfBirth, format.today()), t(`patients.genders.${data.gender}`)].join(' · ')
              : null}
          </p>
          <Link
            to={routePath('patientView', { id: patientId })}
            aria-label={`${t('patients.openRecord')}: ${name}`}
            className="inline-block text-pen-700 underline-offset-2 hover:underline pointer-coarse:-my-2.5 pointer-coarse:py-2.5"
          >
            {t('patients.openRecord')}
          </Link>
        </div>
      </div>
      <div className="flex empty:hidden">
        <AllergyStrip patientId={patientId} />
      </div>
    </div>
  );
}
