import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/Button';
import { NotRead } from '@/features/clinical/NotRead';
import { SheetPart } from '@/features/clinical/Sheet';
import { useTimeline } from '@/features/patients/api';
import { translateKey } from '@/i18n';
import { routePath } from '@/routes/access';
import { useFormat } from '@/utils/format';

/**
 * When the patient comes back: the one place in a visit where that is said. The date, the button that
 * plans it with goals and instructions, and what is on the follow-up list for this visit already.
 */
export function FollowUpPart({
  patientId,
  encounterId,
  dueOn,
  onPlan,
  children,
}: {
  patientId: number;
  encounterId: number;
  /** The date in the notes. */
  dueOn: string | null;
  /** Left out when this person may not plan one. */
  onPlan?: (() => void) | undefined;
  /** The field the date is written in; a finished consultation shows the date itself. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const timeline = useTimeline(patientId, encounterId);
  // The server names each one by its due date: "Follow-up due 2026-12-31".
  const listed = (timeline.data ?? [])
    .filter((item) => item.kind === 'followUp')
    .map((item) => ({ ...item, dueOn: /\d{4}-\d{2}-\d{2}/.exec(item.title)?.[0] ?? null }));
  const writing = children !== undefined;
  const alone = dueOn !== null && !listed.some((item) => item.dueOn === dueOn);
  if (!writing && !alone && listed.length === 0 && !onPlan && !timeline.isError) return null;
  const plan = onPlan ? (
    <Button size={writing ? 'md' : 'sm'} onClick={onPlan}>
      {t('followUps.plan')}
    </Button>
  ) : null;
  return (
    <SheetPart label={t('followUps.one')}>
      <div className="space-y-2">
        {writing ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {children}
            {plan}
          </div>
        ) : alone ? (
          <p className="text-base text-ink">{format.date(dueOn)}</p>
        ) : null}
        {listed.map((item) => (
          <p key={item.id} className="text-sm text-graphite-600">
            <Link
              to={`${routePath('patientView', { id: patientId })}?tab=visits`}
              className="font-medium text-ink hover:text-pen-700 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5"
            >
              {t('encounters.followUpListed', { date: format.date(item.dueOn) })}
            </Link>
            {item.status ? ` · ${translateKey(`followUps.statuses.${item.status}`)}` : null}
          </p>
        ))}
        {/* Before the button: one planned twice is one the patient is called for twice. */}
        {timeline.isError ? <NotRead query={timeline}>{t('encounters.followUpNotRead')}</NotRead> : null}
        {writing ? null : plan}
        {writing && timeline.isSuccess && listed.length === 0 ? (
          <p className="max-w-prose text-xs text-graphite-500">
            {t(onPlan ? 'encounters.followUpHint' : 'encounters.followUpDateHint')}
          </p>
        ) : null}
      </div>
    </SheetPart>
  );
}
