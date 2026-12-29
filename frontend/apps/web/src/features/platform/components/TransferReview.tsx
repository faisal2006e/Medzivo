import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { errorMessage, toApiError } from '@/api/client';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { DetailRow } from '@/components/ui/DetailItem';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Spinner } from '@/components/ui/Spinner';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { ErrorCode } from '@/types/envelope';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { paidUntilAfter } from '../billing';
import type { PaymentClaimDto, PaymentClaimStatus } from '../types';

const STATUS_TONES: Record<PaymentClaimStatus, Tone> = {
  waiting: 'flag',
  accepted: 'mark',
  refused: 'neutral',
};

/**
 * The transfers clinics say they have sent to Medzivo's own bank: every waiting one on the Payments
 * page, all of one clinic's on its own tab.
 *
 * <p>A claim is not money. Checking one puts the slip beside what the clinic typed, to be compared
 * with Medzivo's own statement: accepting is what records the payment and moves the clinic's dates,
 * and declining goes back to the clinic in Medzivo's words.</p>
 */
export function TransferReview({ clinicId }: { clinicId?: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [checking, setChecking] = useState<PaymentClaimDto | null>(null);
  const everyClinic = clinicId === undefined;

  const transfers = useQuery({
    queryKey: platformKeys.transfers(clinicId),
    queryFn: ({ signal }) =>
      clinicId === undefined
        ? platformApi.waitingTransfers(signal)
        : platformApi.clinicTransfers(clinicId, signal),
  });

  // A clinic that never sent one needs no table on its tab, not even the outline of one.
  if (!everyClinic && !transfers.isError && !transfers.data?.length) return null;

  const waiting = transfers.data?.filter((claim) => claim.status === 'waiting').length ?? 0;

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('platform.transfers.title')}
        hint={waiting > 0 ? t('platform.transfers.waitingCount', { count: waiting }) : undefined}
        divided
      />
      {transfers.isError ? (
        <ErrorState
          error={transfers.error}
          onRetry={() => void transfers.refetch()}
          retrying={transfers.isFetching}
        />
      ) : !transfers.data ? (
        <div className="animate-late space-y-2 p-4" aria-hidden>
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : transfers.data.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">{t('platform.transfers.empty')}</p>
      ) : (
        <Table label={t('platform.transfers.title')}>
          <thead>
            <tr>
              {everyClinic ? <Th>{t('platform.clinics.clinic')}</Th> : null}
              <Th className={everyClinic ? 'max-sm:hidden' : ''}>{t('platform.clinic.paidOn')}</Th>
              {everyClinic ? null : (
                <Th className="max-sm:hidden">{t('platform.clinic.status')}</Th>
              )}
              <Th className="max-sm:hidden">{t('platform.transfers.paysFor')}</Th>
              <Th className="max-md:hidden">{t('platform.clinic.reference')}</Th>
              <Th className="max-lg:hidden">{t('platform.transfers.sent')}</Th>
              <Th end>{t('platform.clinic.amount')}</Th>
              <Th>
                <span className="sr-only">{t('platform.actionsColumn')}</span>
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {transfers.data.map((claim) => {
              const paysFor = t('platform.transfers.planMonths', {
                plan: claim.planName,
                count: claim.months,
              });
              const amount = format.money(claim.amount);
              // On a phone the plan and the day go under the first column's words.
              const small = 'mt-0.5 block text-xs text-graphite-500 sm:hidden';
              return (
                <tr key={claim.id}>
                  {everyClinic ? (
                    <Td className="py-3">
                      <Link
                        to={`/clinics/${claim.clinicId}`}
                        className="font-medium text-ink hover:text-pen-700 hover:underline pointer-coarse:-my-2.5 pointer-coarse:inline-block pointer-coarse:py-2.5"
                      >
                        {claim.clinicName}
                      </Link>
                      <span className={small}>{paysFor}</span>
                      <span className={small}>{format.date(claim.paidOn)}</span>
                    </Td>
                  ) : null}
                  <Td className={`py-3 ${everyClinic ? 'max-sm:hidden' : ''}`}>
                    <span className="whitespace-nowrap">{format.date(claim.paidOn)}</span>
                    {everyClinic ? null : (
                      <>
                        <span className={small}>{paysFor}</span>
                        <span className="mt-1 block sm:hidden">
                          <ClaimStatus status={claim.status} />
                        </span>
                      </>
                    )}
                  </Td>
                  {everyClinic ? null : (
                    <Td className="py-3 max-sm:hidden">
                      <ClaimStatus status={claim.status} />
                    </Td>
                  )}
                  <Td className="py-3 max-sm:hidden">{paysFor}</Td>
                  <Td className="py-3 break-words max-md:hidden">{claim.reference}</Td>
                  <Td className="py-3 max-lg:hidden">
                    {t('platform.transfers.whenBy', {
                      when: format.dateTime(claim.claimedAt),
                      who: claim.claimedBy,
                    })}
                  </Td>
                  <Td end className="py-3 font-medium whitespace-nowrap">
                    {amount}
                  </Td>
                  <Td className="w-px">
                    <Button
                      size="sm"
                      onClick={() => setChecking(claim)}
                      aria-label={t(
                        claim.status === 'waiting'
                          ? 'platform.transfers.checkNamed'
                          : 'platform.transfers.viewNamed',
                        { amount, clinic: claim.clinicName },
                      )}
                    >
                      {claim.status === 'waiting'
                        ? t('platform.transfers.check')
                        : t('common.view')}
                    </Button>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {checking ? <TransferDialog claim={checking} onClose={() => setChecking(null)} /> : null}
    </Card>
  );
}

function ClaimStatus({ status }: { status: PaymentClaimStatus }) {
  const { t } = useTranslation();
  return (
    <StatusDot tone={STATUS_TONES[status]}>{t(`platform.transfers.status.${status}`)}</StatusDot>
  );
}

/** One transfer: what the clinic typed, the slip beside it, and the answer. */
function TransferDialog({ claim, onClose }: { claim: PaymentClaimDto; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const format = useFormat();
  const [declining, setDeclining] = useState(false);
  // A second press can come before the button is off: an answer leaves here once.
  const sent = useRef(false);
  const amount = format.money(claim.amount);
  const waiting = claim.status === 'waiting';

  const settle = useMutation({
    mutationFn: (reason: string | null) =>
      reason === null
        ? platformApi.acceptTransfer(claim.clinicId, claim.id, null)
        : platformApi.refuseTransfer(claim.clinicId, claim.id, reason),
    onSuccess: async (answered) => {
      // Accepting records a payment: the clinic, its payments, the lists and the dashboard all change.
      await queryClient.invalidateQueries({ queryKey: platformKeys.all });
      toast.success(
        answered.status === 'accepted'
          ? t('platform.transfers.accepted', { clinic: answered.clinicName })
          : t('platform.transfers.refused'),
      );
      onClose();
    },
    onError: (error) => {
      sent.current = false;
      toast.error(errorMessage(error));
      // Somebody else may have answered it meanwhile: the lists show what it is now.
      void queryClient.invalidateQueries({ queryKey: platformKeys.all });
      if (toApiError(error).code === ErrorCode.InvalidState) onClose();
    },
  });
  const answer = (reason: string | null) => {
    if (sent.current) return;
    sent.current = true;
    settle.mutate(reason);
  };

  return (
    <>
      <Dialog
        title={t('platform.transfers.reviewTitle', { clinic: claim.clinicName })}
        onClose={settle.isPending ? () => undefined : onClose}
        wide="xl"
        footer={
          waiting ? (
            <>
              <Button disabled={settle.isPending} onClick={() => setDeclining(true)}>
                {t('platform.transfers.refuse')}
              </Button>
              <Button
                variant="primary"
                busy={settle.isPending && !declining}
                onClick={() => answer(null)}
              >
                {t('platform.transfers.accept')}
              </Button>
            </>
          ) : undefined
        }
      >
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-[19rem_minmax(0,1fr)]">
          <div>
            <p className="text-xl font-semibold text-ink tabular-nums">{amount}</p>
            <dl className="mt-3 border-y border-rule py-1.5">
              <DetailRow label={t('platform.transfers.paysFor')}>
                {t('platform.transfers.planMonths', { plan: claim.planName, count: claim.months })}
              </DetailRow>
              <DetailRow label={t('platform.clinic.paidOn')}>{format.date(claim.paidOn)}</DetailRow>
              <DetailRow label={t('platform.transfers.paidInto')}>{claim.bankName}</DetailRow>
              {claim.reference ? (
                <DetailRow label={t('platform.clinic.reference')}>
                  <span className="select-all">{claim.reference}</span>
                </DetailRow>
              ) : null}
              <DetailRow label={t('platform.transfers.sent')}>
                {t('platform.transfers.whenBy', {
                  when: format.dateTime(claim.claimedAt),
                  who: claim.claimedBy,
                })}
              </DetailRow>
              {claim.note ? (
                <DetailRow label={t('platform.clinic.note')}>{claim.note}</DetailRow>
              ) : null}
            </dl>
            {waiting ? (
              <OnceAccepted claim={claim} />
            ) : (
              <div className="mt-4 space-y-1 text-sm">
                <ClaimStatus status={claim.status} />
                {claim.decision ? <p className="text-ink">{claim.decision}</p> : null}
                {claim.decidedAt && claim.decidedBy ? (
                  <p className="text-graphite-500">
                    {t('platform.transfers.whenBy', {
                      when: format.dateTime(claim.decidedAt),
                      who: claim.decidedBy,
                    })}
                  </p>
                ) : null}
              </div>
            )}
          </div>
          <Slip claim={claim} />
        </div>
      </Dialog>
      {declining ? (
        <ReasonDialog
          title={t('platform.transfers.refuseTitle', { amount, clinic: claim.clinicName })}
          description={t('platform.transfers.refuseBody')}
          label={t('platform.transfers.reason')}
          confirmLabel={t('platform.transfers.refuse')}
          pending={settle.isPending}
          maxLength={500}
          onClose={() => setDeclining(false)}
          onConfirm={(reason) => answer(reason)}
        />
      ) : null}
    </>
  );
}

/**
 * What accepting does, said before it is done: the plan the clinic will be on, and the day it will be
 * paid until, by the server's own rule from the clinic's dates as they are now.
 */
function OnceAccepted({ claim }: { claim: PaymentClaimDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const clinic = useQuery({
    queryKey: platformKeys.clinic(claim.clinicId),
    queryFn: ({ signal }) => platformApi.clinic(claim.clinicId, signal),
    staleTime: 0,
  });
  const now = clinic.data;
  return (
    <section className="mt-5">
      <h3 className="text-sm font-semibold text-ink">{t('platform.transfers.onceAccepted')}</h3>
      <dl className="mt-1.5 border-y border-rule py-1.5">
        <DetailRow label={t('platform.clinic.plan')}>
          {now && now.planId !== claim.planId
            ? t('platform.transfers.planFrom', { plan: claim.planName, from: now.planName })
            : claim.planName}
        </DetailRow>
        <DetailRow label={t('platform.clinic.paidUntil')}>
          {now ? (
            <>
              <span className="font-medium">
                {format.date(paidUntilAfter(now, claim.paidOn, claim.months))}
              </span>
              <span className="block text-graphite-500">
                {now.paidUntil
                  ? t('platform.transfers.paidUntilNow', { date: format.date(now.paidUntil) })
                  : now.trialEndsAt
                    ? t('platform.transfers.trialNow', { date: format.date(now.trialEndsAt) })
                    : null}
              </span>
            </>
          ) : clinic.isError ? (
            <span className="text-graphite-600">{t('platform.transfers.untilUnknown')}</span>
          ) : (
            <Skeleton className="h-5 w-24" />
          )}
        </DetailRow>
      </dl>
      <p className="mt-3 text-sm text-graphite-600">{t('platform.transfers.acceptBody')}</p>
    </section>
  );
}

/** What a slip may be: anything else is shown here at most, never opened as a page of the portal's own. */
const OPENS = /^(?:application\/pdf|image\/(?:png|jpeg|webp))$/;

/** The slip, read with the portal's own token and shown from an object URL that is revoked after. */
function Slip({ claim }: { claim: PaymentClaimDto }) {
  const { t } = useTranslation();
  const [slip, setSlip] = useState<{ url: string; type: string } | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const title = t('platform.transfers.slipTitle', { clinic: claim.clinicName });

  useEffect(() => {
    let gone = false;
    let objectUrl: string | null = null;
    platformApi.transferSlip(claim.clinicId, claim.id).then(
      (blob) => {
        if (gone) return;
        objectUrl = URL.createObjectURL(blob);
        setSlip({ url: objectUrl, type: blob.type });
      },
      (error: unknown) => {
        if (!gone) setFailure(error);
      },
    );
    return () => {
      gone = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again counts up to load it once more
  }, [claim.id, claim.clinicId, attempt]);

  const frame = 'rounded-md border border-rule bg-inset';
  if (failure !== null) {
    return (
      <div className={frame}>
        <ErrorState
          error={failure}
          onRetry={() => {
            setFailure(null);
            setAttempt((count) => count + 1);
          }}
        />
      </div>
    );
  }
  if (slip === null) {
    return (
      <div className={`grid min-h-72 place-items-center ${frame}`}>
        <Spinner />
      </div>
    );
  }
  return (
    <div>
      {slip.type === 'application/pdf' ? (
        // The browser's PDF viewer does not run in a sandboxed frame; only real PDFs and images are stored.
        // oxlint-disable-next-line react/iframe-missing-sandbox
        <iframe title={title} src={slip.url} className={`h-[60vh] w-full ${frame}`} />
      ) : (
        <div className={`flex justify-center p-3 ${frame}`}>
          <img src={slip.url} alt={title} className="max-h-[60vh] object-contain" />
        </div>
      )}
      {OPENS.test(slip.type) ? (
        <a
          href={slip.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block text-sm text-pen-700 hover:underline"
        >
          {t('platform.transfers.openSlip')}
        </a>
      ) : null}
    </div>
  );
}
