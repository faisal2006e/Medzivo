import { useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ChoiceFilter } from '@/components/grid/filters';
import { StatusDot, UsualState, statusTone } from '@/components/ui/Badge';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon, type IconName } from '@/components/ui/Icon';
import { Skeleton } from '@/components/ui/Skeleton';
import { NotRead } from '@/features/clinical/NotRead';
import { DOCUMENT_TYPES } from '@/features/clinical/options';
import { useOpenDocument } from '@/features/documents/useOpenDocument';
import { FollowUpDrawer } from '@/features/followUps/FollowUpDrawer';
import { translateKey } from '@/i18n';
import { routePath } from '@/routes/access';
import type { TimelineItemDto } from '@/types/api';
import { useFormat, type Formatter } from '@/utils/format';
import { useTimeline } from '../api';

const KINDS = ['encounter', 'vitals', 'prescription', 'labOrder', 'document', 'followUp', 'letter'] as const;
type Kind = (typeof KINDS)[number];

/** The sidebar's own icons: one drawing, one meaning. */
const ICONS: Record<Kind, IconName> = {
  encounter: 'clipboardList',
  vitals: 'pulse',
  prescription: 'pill',
  labOrder: 'flask',
  document: 'folder',
  followUp: 'clock',
  letter: 'mail',
};
const STATUS_OF: Partial<Record<Kind, string>> = {
  encounter: 'encounters',
  prescription: 'prescriptions',
  labOrder: 'labOrders',
  followUp: 'followUps',
};
const isKind = (kind: string): kind is Kind => (KINDS as readonly string[]).includes(kind);

/** A finger gets 40px to hit; the line stays as high as its words. */
const LINK =
  'text-start font-medium text-ink hover:text-pen-700 hover:underline pointer-coarse:-my-2.5 pointer-coarse:py-2.5';

/** The server writes a follow-up's due date as `2026-12-31`; a reader gets the clinic's own way. */
function titleOf(item: TimelineItemDto, format: Formatter): string {
  return item.kind === 'followUp'
    ? item.title.replace(/\d{4}-\d{2}-\d{2}/, (date) => format.date(date))
    : item.title;
}

/** A document's detail is its type, as the server stores it; a letter's is an address, a line each. */
function detailOf(item: TimelineItemDto, t: TFunction): string | null {
  if (item.kind === 'letter') return item.detail?.split(/\s*\n\s*/).filter(Boolean).join(', ') ?? null;
  const type = item.kind === 'document' && DOCUMENT_TYPES.find((one) => one === item.detail);
  return type ? t(`documents.types.${type}`) : item.detail;
}

/** Everything that happened to a patient, newest first, by day (spec §4: chronological history). */
export function Timeline({
  patientId,
  encounterId = null,
  title,
}: {
  patientId: number;
  /** Only what was done in this visit. */
  encounterId?: number | null;
  title?: string;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useTimeline(patientId, encounterId);
  const [kind, setKind] = useState('');
  const [followUpId, setFollowUpId] = useState<number | null>(null);
  const days = useMemo(() => {
    const byDay = new Map<string, TimelineItemDto[]>();
    for (const item of query.data ?? []) {
      if (kind && item.kind !== kind) continue;
      const day = format.dayOf(item.at) ?? '';
      byDay.set(day, [...(byDay.get(day) ?? []), item]);
    }
    return [...byDay];
  }, [format, kind, query.data]);
  const present = KINDS.filter((one) => query.data?.some((item) => item.kind === one));

  return (
    <section className="@container">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={`font-semibold text-ink ${encounterId === null ? 'text-md' : 'text-base'}`}>
          {title ?? t('timeline.title')}
        </h2>
        {encounterId === null && present.length > 1 ? (
          <ChoiceFilter
            label={t('timeline.show')}
            value={kind}
            onChange={setKind}
            options={present.map((one) => ({ value: one, label: t(`timeline.kinds.${one}`) }))}
          />
        ) : null}
      </div>
      {query.isPending ? (
        <div className="mt-3 space-y-4" aria-hidden>
          <Skeleton className="h-4 w-44" />
          {Array.from({ length: encounterId === null ? 5 : 2 }, (_, index) => (
            <Skeleton key={index} className="h-10" />
          ))}
        </div>
      ) : query.isError && encounterId !== null ? (
        // In a page's side column it is one line among others, like the ones above it.
        <NotRead query={query} className="mt-1.5">
          {t('timeline.notRead')}
        </NotRead>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.length === 0 ? (
        <p className="mt-1.5 max-w-prose text-sm text-graphite-500">
          {t('timeline.emptyTitle')}
          {encounterId === null ? ` ${t('timeline.emptyBody')}` : null}
        </p>
      ) : (
        <ol className="mt-3 space-y-6">
          {days.map(([day, items]) => (
            <li key={day}>
              <h3 className="border-b border-rule pb-1.5 text-sm font-medium text-graphite-600">
                {format.longDate(day)}
              </h3>
              <ol className="divide-y divide-rule-subtle">
                {items.map((item) => (
                  <Entry key={`${item.kind}:${item.id}`} item={item} patientId={patientId} onFollowUp={setFollowUpId} />
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
      {followUpId !== null ? <FollowUpDrawer id={followUpId} onClose={() => setFollowUpId(null)} /> : null}
    </section>
  );
}

/** One thing that happened: when, what, who. The hour stands in its own column where there is room. */
function Entry({
  item,
  patientId,
  onFollowUp,
}: {
  item: TimelineItemDto;
  patientId: number;
  /** A follow-up has no page of its own: it opens here, over what is being read. */
  onFollowUp: (id: number) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const document = useOpenDocument();
  const kind = isKind(item.kind) ? item.kind : null;
  const words = titleOf(item, format);
  const detail = detailOf(item, t);
  const time = format.time(item.at);
  const by = [item.doctorName, item.branchName].filter(Boolean).join(' · ');
  const of = kind ? STATUS_OF[kind] : undefined;
  // Finished and planned are how things usually stand; colour is for what waits or went wrong.
  const tone = item.status ? statusTone(item.status) : 'neutral';

  /** Where an entry opens: its own page, or the part of this patient's record that holds it. */
  const pathOf = (): string | null => {
    const part = (tab: string) => `${routePath('patientView', { id: patientId })}?tab=${tab}`;
    switch (kind) {
      case 'encounter':
        return routePath('encounterView', { id: item.id });
      case 'prescription':
        return routePath('prescriptionView', { id: item.id });
      case 'labOrder':
        return routePath('labOrderView', { id: item.id });
      case 'vitals':
        return part('vitals');
      case 'letter':
        return part('letters');
      default:
        return null;
    }
  };
  const path = pathOf();

  return (
    <li className="flex items-start gap-3 py-2.5 text-sm">
      <span className="hidden w-16 shrink-0 text-graphite-500 @md:block">{time}</span>
      <Icon name={kind ? ICONS[kind] : 'file'} className="mt-0.5 text-graphite-400" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          {path ? (
            <Link className={LINK} to={path}>
              {words}
            </Link>
          ) : kind === 'document' ? (
            <button type="button" className={LINK} disabled={document.opening} onClick={() => void document.open(item.id)}>
              {words}
            </button>
          ) : kind === 'followUp' ? (
            <button type="button" className={LINK} onClick={() => onFollowUp(item.id)}>
              {words}
            </button>
          ) : (
            <span className="font-medium text-ink">{words}</span>
          )}
          {item.status && of ? (
            tone === 'flag' || tone === 'strike' ? (
              <StatusDot tone={tone}>{translateKey(`${of}.statuses.${item.status}`)}</StatusDot>
            ) : (
              <UsualState>{translateKey(`${of}.statuses.${item.status}`)}</UsualState>
            )
          ) : null}
        </div>
        {detail ? <p className="text-graphite-700">{detail}</p> : null}
        <p className="text-xs text-graphite-500">
          <span className="@md:hidden">{by ? `${time} · ` : time}</span>
          {by}
        </p>
      </div>
    </li>
  );
}
