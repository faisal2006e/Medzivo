import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/Icon';
import { useAllergies } from '@/features/patients/api';
import { useAuth } from '@/hooks/useAuth';
import { P } from '@/types/permissions';
import { NotRead } from './NotRead';

const MAY_SEE = [P.Clinical.View, P.Prescription.View, P.Lab.View] as const;
/** As tall as one line of the warning, so nothing under it moves when the answer comes. */
const QUIET = 'flex min-h-8 items-center text-sm text-graphite-500';

/**
 * What a patient must not be given, beside everything written for them. "No known allergies" is only
 * said when the list was read: a list that did not load says that instead, and one that could not be
 * read again keeps what was known and says so too.
 */
export function AllergyStrip({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const allowed = can(MAY_SEE);
  const allergies = useAllergies(patientId, allowed);
  if (!allowed) return null;
  // Said, and its line kept: an empty space would read as "no allergies".
  if (allergies.isPending) return <p className={QUIET}>{t('allergies.checking')}</p>;
  const active = (allergies.data ?? []).filter((allergy) => allergy.isActive);
  if (active.length === 0 && !allergies.isError) return <p className={QUIET}>{t('allergies.none')}</p>;
  return (
    <div className="flex items-start gap-2 rounded-md bg-strike-50 px-3 py-1.5 text-sm text-strike-800">
      <Icon name="alert" size={16} className="mt-px text-strike-600" />
      <div>
        {active.length > 0 ? (
          <p>
            {t('allergies.strip')}{' '}
            {active.map((allergy, index) => (
              <Fragment key={allergy.id}>
                {index > 0 ? ', ' : null}
                <span className="font-semibold text-strike-900">{allergy.substance}</span>
                {` (${t(`allergies.severities.${allergy.severity}`).toLocaleLowerCase()})`}
              </Fragment>
            ))}
          </p>
        ) : null}
        {allergies.isError ? (
          <NotRead query={allergies}>{t('allergies.notRead')}</NotRead>
        ) : null}
      </div>
    </div>
  );
}
