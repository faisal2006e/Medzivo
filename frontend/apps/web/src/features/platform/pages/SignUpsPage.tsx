import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { errorMessage } from '@/api/client';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import type { SignUpDto, SignUpStatus } from '../types';

const STATUS_TONES: Record<SignUpStatus, Tone> = {
  waiting: 'flag',
  created: 'mark',
  expired: 'neutral',
  refused: 'neutral',
};

/**
 * `/sign-ups`: everyone who has asked for a clinic on medzivo.net, newest first.
 *
 * Waiting means the email went and nobody has opened the link yet: no clinic, no database, no account,
 * and the address held for them for two days. Medzivo can decline one before that happens (a name it
 * would rather not hand out), which kills the link and frees the address again.
 */
export default function SignUpsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const format = useFormat();
  const queryClient = useQueryClient();
  const [refusing, setRefusing] = useState<SignUpDto | null>(null);

  const signUps = useQuery({
    queryKey: platformKeys.signUps(),
    queryFn: ({ signal }) => platformApi.signUps(signal),
  });
  const settings = useQuery({
    queryKey: platformKeys.settings(),
    queryFn: ({ signal }) => platformApi.settings(signal),
    staleTime: 5 * 60_000,
  });

  const refuse = useMutation({
    mutationFn: ({ signUp, reason }: { signUp: SignUpDto; reason: string }) =>
      platformApi.refuseSignUp(signUp.id, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: platformKeys.signUps() });
      toast.success(t('platform.signUps.refused'));
      setRefusing(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  // On a phone everything goes under the clinic's name: columns would break every address in two.
  const phone = useMediaQuery('(max-width: 639px)');
  const waiting = signUps.data?.filter((signUp) => signUp.status === 'waiting').length ?? 0;

  const decline = (signUp: SignUpDto) =>
    signUp.status === 'waiting' ? (
      <Button size="sm" onClick={() => setRefusing(signUp)}>
        {t('platform.signUps.refuse')}
      </Button>
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('platform.signUps.title')}
        subtitle={waiting > 0 ? t('platform.signUps.waitingCount', { count: waiting }) : undefined}
      />

      {settings.data?.signUpOpen === false ? (
        <Notice
          title={t('platform.signUps.closedTitle')}
          actions={
            <Link to="/settings" className={buttonClass('secondary', 'sm')}>
              {t('platform.settings.title')}
            </Link>
          }
        >
          {t('platform.signUps.closedBody')}
        </Notice>
      ) : null}

      <Card className="overflow-hidden">
        {signUps.isError ? (
          <ErrorState
            error={signUps.error}
            onRetry={() => void signUps.refetch()}
            retrying={signUps.isFetching}
          />
        ) : !signUps.data ? (
          <div className="animate-late space-y-2 p-4" aria-hidden>
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-10" />
            ))}
          </div>
        ) : signUps.data.length === 0 ? (
          <EmptyState
            title={t('platform.signUps.emptyTitle')}
            body={t('platform.signUps.emptyBody')}
          />
        ) : (
          <Table label={t('platform.signUps.title')}>
            <thead>
              <tr>
                <Th>{t('platform.clinics.clinic')}</Th>
                {phone ? null : <Th>{t('platform.clinics.status')}</Th>}
                <Th className="max-lg:hidden">{t('platform.clinics.plan')}</Th>
                <Th className="max-md:hidden">{t('platform.clinics.contact')}</Th>
                <Th className="max-lg:hidden">{t('platform.signUps.asked')}</Th>
                {phone ? null : (
                  <Th>
                    <span className="sr-only">{t('platform.actionsColumn')}</span>
                  </Th>
                )}
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {signUps.data.map((signUp) => {
                const contact = (
                  <>
                    <span className="block text-ink">{signUp.contactName}</span>
                    <a
                      href={`mailto:${signUp.email}`}
                      className="block w-fit wrap-anywhere hover:text-ink hover:underline sm:wrap-break-word"
                    >
                      {signUp.email}
                    </a>
                    {signUp.phone ? <span className="block">{signUp.phone}</span> : null}
                  </>
                );
                const status = (
                  <>
                    <StatusDot tone={STATUS_TONES[signUp.status]}>
                      {t(`platform.signUps.status.${signUp.status}`)}
                    </StatusDot>
                    {signUp.status === 'waiting' || signUp.reason ? (
                      <span className="mt-0.5 block ps-3.75 text-xs text-graphite-500 sm:max-w-60">
                        {signUp.reason ??
                          t('platform.signUps.linkUntil', {
                            when: format.dateTime(signUp.expiresAt),
                          })}
                      </span>
                    ) : null}
                  </>
                );
                return (
                  <tr key={signUp.id}>
                    <Td className="py-3">
                      {signUp.clinicId === null ? (
                        <span className="font-medium">{signUp.businessName}</span>
                      ) : (
                        <Link
                          to={`/clinics/${signUp.clinicId}`}
                          className="font-medium text-ink hover:text-pen-700 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5"
                        >
                          {signUp.businessName}
                        </Link>
                      )}
                      <span className="mt-0.5 block wrap-anywhere text-graphite-600">
                        {signUp.code}
                      </span>
                      {phone ? <div className="mt-1">{status}</div> : null}
                      <span className="mt-1 block text-xs text-graphite-500 lg:hidden">
                        <span className="block">{signUp.planName}</span>
                        {t('platform.signUps.askedAt', { when: format.dateTime(signUp.askedAt) })}
                      </span>
                      <div className="mt-1.5 text-graphite-600 md:hidden">{contact}</div>
                      {phone && signUp.status === 'waiting' ? (
                        <div className="mt-2">{decline(signUp)}</div>
                      ) : null}
                    </Td>
                    {phone ? null : <Td className="py-3">{status}</Td>}
                    <Td className="py-3 max-lg:hidden">{signUp.planName}</Td>
                    <Td className="py-3 text-graphite-600 max-md:hidden">{contact}</Td>
                    <Td className="py-3 whitespace-nowrap max-lg:hidden">
                      {format.dateTime(signUp.askedAt)}
                    </Td>
                    {phone ? null : <Td className="w-px">{decline(signUp)}</Td>}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {refusing ? (
        <ReasonDialog
          title={t('platform.signUps.refuseTitle', { clinic: refusing.businessName })}
          description={t('platform.signUps.refuseBody', { email: refusing.email })}
          label={t('platform.signUps.reason')}
          confirmLabel={t('platform.signUps.refuse')}
          pending={refuse.isPending}
          maxLength={300}
          onClose={() => setRefusing(null)}
          onConfirm={(reason) => refuse.mutate({ signUp: refusing, reason })}
        />
      ) : null}
    </div>
  );
}
