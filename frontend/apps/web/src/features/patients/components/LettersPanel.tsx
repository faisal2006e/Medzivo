import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { Section } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useChange } from '@/features/clinical/change';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import { routePath } from '@/routes/access';
import type { LetterDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useLetters } from '../api';

/** Where a letter about this patient is written: a page of its own, in a tab of its own. */
export const letterPath = (patientId: number, encounterId: number | null = null) =>
  `${routePath('letterNew', { id: patientId })}${encounterId === null ? '' : `?encounterId=${encounterId}`}`;

export function LettersPanel({ patientId }: { patientId: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can, user } = useAuth();
  const query = useLetters(patientId);
  const change = useChange();
  const { print, printing } = usePrint();
  const [withdrawing, setWithdrawing] = useState<LetterDto | null>(null);
  // A letter is signed by being written, so only a doctor writes one.
  const mayWrite = can(P.Encounter.Sign) && user?.doctor !== null;

  return (
    <Section
      className="max-w-4xl"
      title={t('letters.title')}
      actions={
        mayWrite ? (
          <Link className={buttonClass(can([P.Encounter.Write, P.Appointment.Manage]) ? 'secondary' : 'primary', 'sm')} to={letterPath(patientId)}>
            {t('letters.write')}
          </Link>
        ) : null
      }
    >
      {query.isPending ? (
        <Skeleton className="h-24" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.length === 0 ? (
        <p className="max-w-prose text-sm text-graphite-500">
          {t('letters.emptyTitle')} {t('letters.emptyBody')}
        </p>
      ) : (
        <ul className="divide-y divide-rule-subtle border-t border-rule-subtle">
          {query.data.map((letter) => (
            <li key={letter.id} className="flex items-start gap-2 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <p className={`text-base font-medium ${letter.withdrawnAt ? 'text-graphite-600' : 'text-ink'}`}>
                    {letter.subject}
                  </p>
                  {letter.withdrawnAt ? <StatusDot>{t('letters.withdrawn')}</StatusDot> : null}
                </div>
                <p className="text-graphite-600">
                  {[t(`letters.kinds.${letter.kind}`), letter.recipient.split('\n')[0]].filter(Boolean).join(' · ')}
                </p>
                <p className="text-graphite-500">
                  {[format.date(letter.writtenOn), letter.doctorName, letter.withdrawnReason].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Button size="sm" variant="ghost" disabled={printing} onClick={() => void print('letter', letter.id)}>
                {t('clinical.print')}
              </Button>
              {!letter.withdrawnAt && user?.doctor?.id === letter.doctorId && can(P.Encounter.Sign) ? (
                <ActionMenu
                  label={t('letters.actions', { name: letter.subject })}
                  items={[{ key: 'withdraw', label: t('letters.withdraw'), danger: true, onSelect: () => setWithdrawing(letter) }]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {withdrawing ? (
        <ReasonDialog
          title={t('letters.withdrawTitle')}
          description={t('letters.withdrawBody')}
          label={t('fields.reason')}
          confirmLabel={t('letters.withdraw')}
          destructive
          pending={change.busy}
          minLength={{ length: 5, message: t('clinical.reasonTooShort') }}
          maxLength={1000}
          onClose={() => setWithdrawing(null)}
          onConfirm={(reason) =>
            void change
              .run(() => apiPost<LetterDto>(API.LETTERS.WITHDRAW(withdrawing.id), { reason }), t('letters.withdrawnDone'))
              .then((done) => (done ? setWithdrawing(null) : undefined))
          }
        />
      ) : null}
    </Section>
  );
}
