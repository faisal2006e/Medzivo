import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiGet, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { blankToNull } from '@/components/form';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DetailItem } from '@/components/ui/DetailItem';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { AppointmentDialog } from '@/features/appointments/AppointmentDialog';
import { useInvalidateClinical } from '@/features/clinical/change';
import { FieldsDialog, type FieldSpec } from '@/features/clinical/FieldsDialog';
import { TextBlock } from '@/features/clinical/TextBlock';
import { PatientBrief, PatientPhone } from '@/features/patients/components/PatientBrief';
import { usePrint } from '@/features/printing/usePrint';
import { useAuth } from '@/hooks/useAuth';
import type { FollowUpDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { daysOverdue, isOpen } from './due';
import { FollowUpDialog } from './FollowUpDialog';

/**
 * One follow-up, in the shape of an appointment's drawer: the patient and their number, when it is
 * due and how late that is, then the plan. Booking them in comes first while nothing is booked.
 */
export function FollowUpDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can } = useAuth();
  const invalidate = useInvalidateClinical();
  const { print, printing } = usePrint();
  /** `completed` and `cancelled` are the two ways it ends. */
  const [doing, setDoing] = useState<'edit' | 'book' | 'completed' | 'cancelled' | null>(null);
  const query = useQuery({
    queryKey: queryKeys.followUps.detail(id),
    queryFn: ({ signal }) => apiGet<FollowUpDto>(API.FOLLOW_UPS.DETAIL(id), undefined, signal),
  });
  const plan = query.data;
  const late = plan ? daysOverdue(plan, format.today()) : 0;
  const mayChange = plan !== undefined && isOpen(plan) && can(P.Clinical.FollowUp);
  const mayBook = plan?.status === 'planned' && can(P.Appointment.Manage);
  const ending = doing === 'completed' || doing === 'cancelled' ? doing : null;
  const outcome = useMemo<FieldSpec[]>(
    () => [
      {
        name: 'outcome',
        label: t(ending === 'cancelled' ? 'fields.reason' : 'followUps.outcome'),
        kind: 'long',
        max: 4000,
      },
    ],
    [ending, t],
  );
  const changed = () => onChanged?.();
  const printNow = () => void print('followUp', id);
  const rare: ActionMenuItem[] = [
    { key: 'edit', label: t('common.edit'), onSelect: () => setDoing('edit') },
    { key: 'print', label: t('clinical.print'), disabled: printing, onSelect: printNow },
    { key: 'cancel', label: t('followUps.cancel'), danger: true, separated: true, onSelect: () => setDoing('cancelled') },
  ];

  return (
    <Drawer
      title={plan?.patientName ?? t('followUps.one')}
      description={
        plan ? (
          <>
            <PatientPhone patientId={plan.patientId} />
            <p className="mt-2 text-ink">{t('followUps.due', { date: format.longDate(plan.dueOn) })}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-graphite-600">
              {plan.doctorName}
              {/* Late says it is planned; that somebody is booked already is worth a word of its own. */}
              {late > 0 && plan.status === 'planned' ? null : <Badge>{t(`followUps.statuses.${plan.status}`)}</Badge>}
              {late > 0 ? <Badge tone="strike">{t('followUps.overdueBy', { count: late })}</Badge> : null}
            </p>
          </>
        ) : undefined
      }
      onClose={onClose}
      footer={
        plan ? (
          <>
            {mayChange ? (
              <>
                <ActionMenu label={t('patients.more', { name: `${t('followUps.one')}, ${plan.patientName}` })} size="md" items={rare} />
                {/* Both are everyday ends of the same telephone call, so neither hides in the menu. */}
                <Button variant={mayBook ? 'secondary' : 'primary'} onClick={() => setDoing('completed')}>
                  {t('followUps.done')}
                </Button>
              </>
            ) : (
              <Button busy={printing} onClick={printNow}>
                {t('clinical.print')}
              </Button>
            )}
            {mayBook ? (
              <Button variant="primary" onClick={() => setDoing('book')}>
                {t('appointments.book')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {query.isPending ? (
        <Skeleton className="h-48" />
      ) : !plan ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="space-y-4">
          <PatientBrief patientId={plan.patientId} name={plan.patientName} />
          {plan.goals || plan.instructions || plan.outcome ? (
            <dl className="space-y-4 border-t border-rule-subtle pt-4">
              {(['goals', 'instructions', 'outcome'] as const).map((part) =>
                plan[part] ? (
                  <DetailItem key={part} label={t(`followUps.${part}`)}>
                    <TextBlock>{plan[part]}</TextBlock>
                  </DetailItem>
                ) : null,
              )}
            </dl>
          ) : null}
        </div>
      )}
      {plan && doing === 'edit' ? <FollowUpDialog followUp={plan} onClose={() => setDoing(null)} onSaved={changed} /> : null}
      {plan && doing === 'book' ? (
        <AppointmentDialog
          seed={{
            patientId: plan.patientId,
            doctorId: plan.doctorId,
            // Nobody comes on a day that is over: a late one is booked from today.
            date: late > 0 ? format.today() : plan.dueOn,
            reason: t('followUps.one'),
            followUpId: plan.id,
          }}
          onClose={() => setDoing(null)}
          onSaved={changed}
        />
      ) : null}
      {plan && ending ? (
        <FieldsDialog
          title={t(ending === 'completed' ? 'followUps.done' : 'followUps.cancel')}
          submitLabel={t(ending === 'completed' ? 'followUps.done' : 'followUps.cancel')}
          {...(ending === 'cancelled' ? { dismissLabel: t('followUps.keep') } : {})}
          fields={outcome}
          values={{ outcome: '' }}
          onClose={() => setDoing(null)}
          onSubmit={async (values) => {
            await apiPost<FollowUpDto>(API.FOLLOW_UPS.CLOSE(id), {
              completed: ending === 'completed',
              outcome: blankToNull(values.outcome),
            });
            void invalidate();
            changed();
            setDoing(null);
          }}
        />
      ) : null}
    </Drawer>
  );
}
