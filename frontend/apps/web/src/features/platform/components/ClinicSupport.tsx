import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '@/api/client';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import type { SupportSessionDto, SupportSessionLink, SupportSessionStatus } from '../types';

const STATUS_TONES: Record<SupportSessionStatus, Tone> = {
  waiting: 'flag',
  active: 'mark',
  ended: 'neutral',
  expired: 'neutral',
};

/** The server's word for who ended a visit nobody ended: its hour ran out. */
const BY_THE_CLOCK = 'time';

export const supportKey = (clinicId: number) =>
  [...platformKeys.clinic(clinicId), 'support'] as const;

/** Whole seconds until an instant; 0 once it has passed. */
function secondsUntil(instant: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(instant) - now) / 1000));
}

/**
 * The link of a support visit just started (docs/27). It is a way in to the clinic, so it is not shown
 * as text to copy: one button opens it in a new tab, once, until it runs out two minutes after it
 * was made.
 */
export function SupportLinkDialog({
  link,
  clinicName,
  onClose,
}: {
  link: SupportSessionLink;
  clinicName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [now, setNow] = useState(() => Date.now());
  const left = secondsUntil(link.linkExpiresAt, now);

  useEffect(() => {
    if (left === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [left]);

  return (
    <Dialog
      title={t('platform.clinic.supportLinkTitle', { name: clinicName })}
      description={t('platform.clinic.supportLinkBody', {
        time: format.time(link.linkExpiresAt),
        ends: format.time(link.endsAt),
      })}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>{t('common.close')}</Button>
          {left > 0 ? (
            <a
              href={link.enterUrl}
              target="_blank"
              rel="noopener noreferrer"
              // Opened once is spent: the dialog goes, after the browser has followed the link.
              onClick={() => window.setTimeout(onClose, 0)}
              className={buttonClass('primary')}
            >
              {t('platform.clinic.supportOpen')}
            </a>
          ) : null}
        </>
      }
    >
      {left > 0 ? (
        <p className="text-sm text-graphite-600 tabular-nums">
          {t('platform.clinic.supportLinkLeft', {
            time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`,
          })}
        </p>
      ) : (
        <Notice tone="flag" live="alert">
          {t('platform.clinic.supportLinkExpired')}
        </Notice>
      )}
    </Dialog>
  );
}

/** A visit that can still be ended: its link waits, or somebody is in the clinic on it. */
const open = (visit: SupportSessionDto) => visit.status === 'waiting' || visit.status === 'active';

/** The clinic's support visits, as the clinic itself lists them, with End for one waiting or under way. */
export function SupportVisits({
  clinicId,
  onStart,
}: {
  clinicId: number;
  /** Starts a visit; not given for a closed clinic, which is closed to support too. */
  onStart?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [ending, setEnding] = useState<SupportSessionDto | null>(null);
  // On a phone End does not fit beside the visit: it stands under it.
  const phone = useMediaQuery('(max-width: 767px)');
  const visits = useQuery({
    queryKey: supportKey(clinicId),
    queryFn: ({ signal }) => platformApi.supportSessions(clinicId, signal),
  });
  const end = useMutation({
    mutationFn: (visit: SupportSessionDto) => platformApi.endSupportSession(clinicId, visit.id),
    onSuccess: () => {
      setEnding(null);
      toast.success(t('platform.clinic.supportEnded'));
      void queryClient.invalidateQueries({ queryKey: supportKey(clinicId) });
      void queryClient.invalidateQueries({
        queryKey: [...platformKeys.clinic(clinicId), 'activity'],
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('platform.clinic.supportVisits')}
        hint={t('platform.clinic.supportVisitsHint')}
        actions={
          onStart ? (
            <Button size="sm" onClick={onStart}>
              {t('platform.clinic.supportSignIn')}
            </Button>
          ) : null
        }
        divided
      />
      {visits.isError ? (
        <ErrorState
          error={visits.error}
          onRetry={() => void visits.refetch()}
          retrying={visits.isFetching}
        />
      ) : !visits.data ? (
        <div className="animate-late space-y-2 p-4" aria-hidden>
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : visits.data.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">{t('platform.clinic.supportNone')}</p>
      ) : (
        <Table label={t('platform.clinic.supportVisits')} minWidth="md:min-w-[40rem]">
          <thead>
            <tr>
              <Th>{t('platform.clinic.supportWho')}</Th>
              <Th className="max-md:hidden">{t('platform.clinic.supportWhen')}</Th>
              <Th>{t('platform.clinic.status')}</Th>
              <Th className="max-md:hidden">{t('platform.clinic.reason')}</Th>
              <Th className="max-md:hidden">
                <span className="sr-only">{t('platform.actionsColumn')}</span>
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {visits.data.map((visit) => (
              <tr key={visit.id}>
                <Td className="md:min-w-40">
                  <span className="block font-medium">{visit.staffName}</span>
                  <span className="block text-xs break-all text-graphite-500">
                    {visit.staffEmail}
                  </span>
                  {/* Narrow, the rest of the row stands under the name. */}
                  <span className="block text-xs text-graphite-500 md:hidden">
                    {format.dateTime(visit.createdAt)}
                  </span>
                  <span className="mt-1 block md:hidden">{visit.reason}</span>
                  {phone && open(visit) ? (
                    <Button size="sm" className="mt-2" onClick={() => setEnding(visit)}>
                      {t('platform.clinic.supportEnd')}
                    </Button>
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap max-md:hidden">
                  {format.dateTime(visit.createdAt)}
                </Td>
                <Td className="md:min-w-42">
                  <StatusDot tone={STATUS_TONES[visit.status]}>
                    {t(`platform.clinic.supportStatus.${visit.status}`)}
                  </StatusDot>
                  {visit.endedBy ? (
                    <span className="mt-0.5 block ps-3.75 text-xs wrap-anywhere text-graphite-500">
                      {visit.endedBy === BY_THE_CLOCK
                        ? t('platform.clinic.supportEndedByTime')
                        : t('platform.clinic.supportEndedBy', { name: visit.endedBy })}
                    </span>
                  ) : null}
                </Td>
                {/* These widths leave End in sight on a 1024-pixel screen. */}
                <Td className="min-w-40 max-md:hidden">{visit.reason}</Td>
                <Td end className="max-md:hidden">
                  {!phone && open(visit) ? (
                    <Button size="sm" onClick={() => setEnding(visit)}>
                      {t('platform.clinic.supportEnd')}
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {ending ? (
        <ConfirmDialog
          title={t('platform.clinic.supportEndTitle', { name: ending.staffName })}
          description={t('platform.clinic.supportEndBody')}
          confirmLabel={t('platform.clinic.supportEnd')}
          destructive={false}
          pending={end.isPending}
          onConfirm={() => end.mutate(ending)}
          onClose={() => setEnding(null)}
        />
      ) : null}
    </Card>
  );
}
