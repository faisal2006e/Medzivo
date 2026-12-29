import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { usePatient } from '@/features/patients/api';
import { routePath } from '@/routes/access';
import { useFormat } from '@/utils/format';
import { AllergyStrip } from './AllergyStrip';
import { Avatar } from './Avatar';
import { PatientFacts } from './PatientFacts';

/**
 * The top of a page written for one patient: the person first, as on their own record, and right under
 * the name what they must not be given. The record's own number, doctor and date head the paper below.
 */
export function PatientPageHeader({
  parent,
  patientId,
  name,
  badge,
  menu,
  actions,
}: {
  parent: { to: string; label: string };
  patientId: number;
  name: string;
  /** The state of the record the page is about. */
  badge?: ReactNode;
  /** What is seldom done to this record, `of` which its number says. Nothing in it, no menu. */
  menu?: { of: string; items: ActionMenuItem[] };
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const { data } = usePatient(patientId);
  return (
    <div className="space-y-3">
      <PageHeader
        parent={parent}
        picture={<Avatar name={name} url={data?.photoUrl ?? null} size={56} />}
        title={
          <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              to={routePath('patientView', { id: patientId })}
              className="underline-offset-4 hover:text-pen-700 hover:underline"
            >
              {name}
            </Link>
            {badge}
          </span>
        }
        subtitle={
          <span className="block min-h-5">
            <PatientFacts patientId={patientId} />
          </span>
        }
        actions={
          menu && menu.items.length > 0 ? (
            <>
              {/* First on a wide page, as everywhere; on a phone, after the buttons that wrap. */}
              <span className="max-sm:order-last">
                <ActionMenu label={t('patients.more', { name: menu.of })} items={menu.items} />
              </span>
              {actions}
            </>
          ) : (
            actions
          )
        }
      />
      {/* As wide as its words, as on the patient's own page. */}
      <div className="flex empty:hidden">
        <AllergyStrip patientId={patientId} />
      </div>
      {data?.emergencyUntil ? (
        <Notice tone="flag" title={t('patients.emergency.active')}>
          {t('patients.emergency.activeUntil', { when: format.dateTime(data.emergencyUntil) })}
        </Notice>
      ) : null}
    </div>
  );
}
