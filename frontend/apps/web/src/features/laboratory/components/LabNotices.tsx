import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { apiGet } from '@/api/client';
import { API } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { IconButton } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { NotRead } from '@/features/clinical/NotRead';
import { useAuth } from '@/hooks/useAuth';
import { ROUTES, routePath } from '@/routes/access';
import type { LabNoticeDto } from '@/types/api';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';

const EVERY = 60_000;

/** What cannot wait stands first: urgent ones, then those out of range; within each, the longest waiting. */
const byNeed = (a: LabNoticeDto, b: LabNoticeDto) =>
  Number(b.isUrgent) - Number(a.isUrgent) || Number(b.hasFlags) - Number(a.hasFlags);

/** The doctor's bell: results of theirs that were verified and not looked at yet. Opening one clears it. */
export function LabNotices({ align = 'end' }: { align?: 'start' | 'end' }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { can, user } = useAuth();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const enabled = can(P.Lab.View) && user?.doctor != null;
  const query = useQuery({
    queryKey: queryKeys.labOrders.notices(),
    queryFn: ({ signal }) => apiGet<LabNoticeDto[]>(API.LAB_ORDERS.NOTICES, undefined, signal),
    enabled,
    refetchInterval: EVERY,
  });
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        setOpen(false);
        if (box.current?.contains(document.activeElement)) bell.current?.focus();
      } else if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', away);
    };
  }, [open]);
  if (!enabled) return null;
  const notices = (query.data ?? []).toSorted(byNeed);
  const count = notices.length;
  const flagged = notices.some((notice) => notice.hasFlags);
  return (
    <div ref={box} className="relative">
      <IconButton
        ref={bell}
        variant="ghost"
        size="sm"
        icon="bell"
        // A bell that could not ask says so, also to somebody who cannot see its mark.
        label={query.isError && count === 0 ? t('labNotices.labelNotRead') : t('labNotices.label', { count })}
        aria-expanded={open}
        onClick={() => setOpen((is) => !is)}
      />
      {count > 0 ? (
        // Red when a result is out of range, as it is everywhere else; otherwise only a number.
        <span
          aria-hidden
          className={`pointer-events-none absolute -end-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-2xs leading-none font-medium text-white ${
            flagged ? 'bg-strike-600' : 'bg-graphite-700'
          }`}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : query.isError ? (
        <span aria-hidden className="pointer-events-none absolute end-0.5 top-0.5 size-2 rounded-full bg-strike-600" />
      ) : null}
      {open ? (
        <section
          aria-labelledby={titleId}
          className={`animate-fade-in absolute top-full z-50 mt-1 w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-rule bg-surface shadow-lg ${align === 'start' ? 'start-0' : 'end-0'}`}
        >
          <h2 id={titleId} className="border-b border-rule px-4 py-2.5 text-sm font-semibold text-ink">
            {t('labNotices.title')}
          </h2>
          {query.isError ? (
            <NotRead query={query} className="px-4 py-3">
              {t(count > 0 ? 'labNotices.notReadAgain' : 'labNotices.notRead')}
            </NotRead>
          ) : null}
          {query.isPending ? (
            <div aria-hidden className="space-y-2 px-4 py-3">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-56" />
            </div>
          ) : count > 0 ? (
            <ul className={`max-h-96 divide-y divide-rule-subtle overflow-y-auto ${query.isError ? 'border-t border-rule' : ''}`}>
              {notices.map((notice) => (
                <li key={notice.id}>
                  <Link
                    to={routePath('labOrderView', { id: notice.id })}
                    onClick={() => setOpen(false)}
                    className="block px-4 py-2.5 hover:bg-graphite-50 focus-visible:outline-offset-[-2px]"
                  >
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium text-ink">{notice.patientName}</span>
                      {notice.hasFlags ? (
                        <span className="shrink-0 font-semibold text-strike-700">{t('labOrders.outOfRange')}</span>
                      ) : null}
                    </span>
                    <span className="text-xs text-graphite-500">
                      {notice.isUrgent ? (
                        <>
                          <span className="font-semibold text-ink">{t('labOrders.urgent')}</span>
                          {' · '}
                        </>
                      ) : null}
                      {notice.number} · {format.dateTime(notice.verifiedAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : query.isError ? null : (
            <p className="px-4 py-4 text-sm text-graphite-500">{t('labNotices.none')}</p>
          )}
          <Link
            to={ROUTES.labOrders.path}
            onClick={() => setOpen(false)}
            className="block border-t border-rule px-4 py-2.5 text-sm text-pen-700 hover:bg-graphite-50 focus-visible:outline-offset-[-2px]"
          >
            {t('labNotices.all')}
          </Link>
        </section>
      ) : null}
    </div>
  );
}
