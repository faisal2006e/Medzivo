import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreenRefresh } from '@/components/screen/ScreenRefresh';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { useEndSupportSession, useSupportSessions } from '../api';
import type { SupportSessionDto, SupportSessionStatus } from '../types';

const STATUS_TONES: Record<SupportSessionStatus, Tone> = {
  waiting: 'flag',
  active: 'mark',
  ended: 'neutral',
  expired: 'neutral',
};

/** What the server writes as who ended a visit whose hour ran out (SupportSession.EndByTime). */
const BY_THE_CLOCK = 'time';

/**
 * `/settings/support` (Settings.View; ending a visit needs Settings.Update): every time Medzivo's
 * support team came into the clinic (docs/27): who, why, when, and whether they are in it now. A visit
 * waiting for its link or under way can be ended here at once.
 */
export default function SupportAccessPage() {
  const { t } = useTranslation();
  const visits = useSupportSessions();
  const screen = useScreenRefresh(visits);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('settings.support.title')}
        onRefresh={screen.refresh}
        refreshing={screen.refreshing}
      />

      <div className="max-w-prose space-y-2 text-sm text-graphite-600">
        <p>{t('settings.support.about')}</p>
        <p>{t('settings.support.aboutRights')}</p>
      </div>

      {visits.isLoadingError ? (
        <ErrorState
          error={visits.error}
          onRetry={() => void visits.refetch()}
          retrying={visits.isFetching}
        />
      ) : !visits.data ? (
        <Skeleton className="h-60" />
      ) : visits.data.length === 0 ? (
        <p className="text-sm text-graphite-600">{t('settings.support.empty')}</p>
      ) : (
        <Visits visits={visits.data} />
      )}
    </div>
  );
}

function Visits({ visits }: { visits: SupportSessionDto[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const report = useErrorReporter();
  const { can } = useAuth();
  const end = useEndSupportSession();
  const [ending, setEnding] = useState<SupportSessionDto | null>(null);
  const mayEnd = can(P.Settings.Update);

  const endNow = async (visit: SupportSessionDto) => {
    try {
      await end.mutateAsync(visit.id);
      toast.success(t('settings.support.ended', { name: visit.staffName }));
    } catch (error) {
      report(error);
    } finally {
      setEnding(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <Table label={t('settings.support.visits')}>
        <thead>
          <tr>
            <Th>{t('settings.support.fields.who')}</Th>
            <Th className="hidden md:table-cell">{t('settings.support.fields.reason')}</Th>
            <Th className="hidden sm:table-cell">{t('common.status')}</Th>
            <Th className="hidden xl:table-cell">{t('settings.support.fields.started')}</Th>
            <Th className="hidden xl:table-cell">{t('settings.support.fields.ends')}</Th>
            {mayEnd ? (
              <Th>
                <span className="sr-only">{t('settings.support.end')}</span>
              </Th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {visits.map((visit) => {
            const open = visit.status === 'waiting' || visit.status === 'active';
            const status = (
              <StatusDot tone={STATUS_TONES[visit.status]}>
                {t(`settings.support.status.${visit.status}`)}
              </StatusDot>
            );
            const signedIn = visit.enteredAt
              ? t('settings.support.signedIn', { time: format.time(visit.enteredAt) })
              : open
                ? t('settings.support.notEntered')
                : t('settings.support.neverEntered');
            // The server's word for a visit nobody ended: its hour ran out.
            const ranOut = visit.endedBy === BY_THE_CLOCK;
            const endedBy = ranOut
              ? t('settings.support.endedByTime')
              : visit.endedBy
                ? t('settings.support.endedBy', { name: visit.endedBy })
                : null;
            // A link nobody opened in time never became a visit, so nothing ended.
            const neverBegan =
              !open && visit.enteredAt === null && (ranOut || visit.endedBy === null);
            return (
              <tr key={visit.id} className="last:[&_td]:border-b-0">
                <Td>
                  <span className="font-medium">{visit.staffName}</span>
                  <span className="block break-words text-graphite-600">{visit.staffEmail}</span>
                  {/* On a narrow screen the row says the rest of itself here. */}
                  <span className="block sm:hidden">{status}</span>
                  <span className="mt-1 block md:hidden">{visit.reason}</span>
                  <span className="block text-graphite-600 tabular-nums xl:hidden">
                    <span className="block whitespace-nowrap">
                      {format.dateTime(visit.createdAt)}
                    </span>
                    <span className="block">{signedIn}</span>
                    {neverBegan ? null : (
                      <span className="block">
                        {t(open ? 'settings.support.endsAt' : 'settings.support.endedAt', {
                          time: format.time(visit.endedAt ?? visit.endsAt),
                        })}{' '}
                        {endedBy}
                      </span>
                    )}
                  </span>
                </Td>
                <Td className="hidden min-w-40 md:table-cell">{visit.reason}</Td>
                <Td className="hidden whitespace-nowrap sm:table-cell">{status}</Td>
                <Td className="hidden whitespace-nowrap tabular-nums xl:table-cell">
                  {format.dateTime(visit.createdAt)}
                  <span className="block text-graphite-600">{signedIn}</span>
                </Td>
                <Td className="hidden tabular-nums xl:table-cell">
                  {neverBegan ? null : (
                    <>
                      <span className="block whitespace-nowrap">
                        {format.dateTime(visit.endedAt ?? visit.endsAt)}
                      </span>
                      {endedBy ? <span className="block text-graphite-600">{endedBy}</span> : null}
                    </>
                  )}
                </Td>
                {mayEnd ? (
                  <Td end>
                    {open ? (
                      <Button size="sm" className="-my-1.5" onClick={() => setEnding(visit)}>
                        {t('settings.support.end')}
                      </Button>
                    ) : null}
                  </Td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </Table>

      {ending ? (
        <ConfirmDialog
          title={t('settings.support.endTitle', { name: ending.staffName })}
          description={t('settings.support.endBody')}
          confirmLabel={t('settings.support.end')}
          pending={end.isPending}
          onConfirm={() => void endNow(ending)}
          onClose={() => setEnding(null)}
        />
      ) : null}
    </Card>
  );
}
