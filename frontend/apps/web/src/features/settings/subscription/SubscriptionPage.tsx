import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreenRefresh } from '@/components/screen/ScreenRefresh';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DetailItem } from '@/components/ui/DetailItem';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Field, FormSection } from '@/components/ui/Field';
import { Textarea } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { FormSkeleton } from '@/components/ui/Skeleton';
import { Table, Td, Th } from '@/components/ui/Table';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useErrorReporter } from '@/hooks/useErrorReporter';
import { P } from '@/types/permissions';
import { useFormat } from '@/utils/format';
import { currencyFormatFor, formatWholeMoney } from '@/utils/money';
import { useAskForPlan, useSubscription, useWithdrawPlanRequest } from '../api';
import { BankTransfer, Transfers } from './BankTransfer';
import type {
  ClinicStatus,
  ClinicSubscriptionDto,
  PlanOfferDto,
  PlanRequestDto,
  PlanRequestStatus,
} from '../types';

const STATUS_TONES: Record<ClinicStatus, Tone> = {
  trial: 'neutral',
  active: 'mark',
  pastDue: 'flag',
  readOnly: 'strike',
  suspended: 'strike',
  cancelled: 'neutral',
};

const REQUEST_TONES: Record<PlanRequestStatus, Tone> = {
  pending: 'flag',
  approved: 'mark',
  refused: 'neutral',
  withdrawn: 'neutral',
};

const LIMITS = ['branches', 'doctors', 'users'] as const;

/** The calendar day after this one. */
const dayAfter = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * `/settings/subscription` (Settings.View; asking and paying need Settings.Update): the clinic's own
 * subscription. The plan it is on and what its dates mean, where to pay, and the plans it could move to.
 *
 * The clinic pays by bank transfer and sends the slip, or asks for a plan; either way Medzivo answers.
 * Asking works even on a clinic gone read-only for owing money: that is exactly when it is needed.
 */
export default function SubscriptionPage() {
  const { t } = useTranslation();
  const subscription = useSubscription();
  const screen = useScreenRefresh(subscription);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title={t('settings.subscription.title')}
        onRefresh={screen.refresh}
        refreshing={screen.refreshing}
      />

      {subscription.isLoadingError ? (
        <ErrorState
          error={subscription.error}
          onRetry={() => void subscription.refetch()}
          retrying={subscription.isFetching}
        />
      ) : !subscription.data ? (
        <FormSkeleton rows={4} />
      ) : (
        <Subscription subscription={subscription.data} />
      )}
    </div>
  );
}

function Subscription({ subscription }: { subscription: ClinicSubscriptionDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const report = useErrorReporter();
  const { can } = useAuth();
  const ask = useAskForPlan();
  const withdraw = useWithdrawPlanRequest();
  const [choosing, setChoosing] = useState<PlanOfferDto | null>(null);
  const [note, setNote] = useState('');
  const askForm = useId();
  const [withdrawing, setWithdrawing] = useState<PlanRequestDto | null>(null);
  const mayChange = can(P.Settings.Update);

  // Medzivo bills in its own currency, not the clinic's: these amounts are written plainly in it.
  const billing = useMemo(
    () =>
      currencyFormatFor({
        currency: subscription.currency,
        currencyDecimals: 2,
        currencyDisplay: 'symbol',
        numberFormat: 'intl',
      }),
    [subscription.currency],
  );
  const amount = (value: string) => formatWholeMoney(value, billing);

  // Owed for: the months are counted from the first day nothing was paid for, not from today.
  const readOnly = subscription.status === 'readOnly';
  const coveredUntil = subscription.paidUntil ?? subscription.trialEndsAt;
  const unpaidFrom =
    coveredUntil && (readOnly || subscription.status === 'pastDue') ? dayAfter(coveredUntil) : null;

  const stopAsking = () => {
    setChoosing(null);
    setNote('');
  };

  const move = async (plan: PlanOfferDto) => {
    try {
      await ask.mutateAsync({ planId: plan.id, note: note.trim() === '' ? null : note.trim() });
      toast.success(t('settings.subscription.asked', { plan: plan.name }));
      stopAsking();
    } catch (caught) {
      report(caught);
    }
  };

  return (
    <div className="space-y-6">
      {subscription.request ? (
        <Notice
          tone="neutral"
          title={t('settings.subscription.waitingTitle', { plan: subscription.request.planName })}
          actions={
            mayChange ? (
              <Button size="sm" onClick={() => setWithdrawing(subscription.request)}>
                {t('settings.subscription.withdraw')}
              </Button>
            ) : null
          }
        >
          {t('settings.subscription.waitingBody', {
            date: format.dateTime(subscription.request.askedAt),
            by: subscription.request.askedBy,
          })}
        </Notice>
      ) : null}

      <div>
        <FormSection title={t('settings.subscription.currentPlan')} cols={1}>
          <dl className="grid grid-cols-2 gap-x-5 gap-y-5 @lg:grid-cols-3">
            <DetailItem label={t('settings.subscription.plan')}>
              <span className="font-medium">{subscription.plan.name}</span>
            </DetailItem>
            <DetailItem label={t('settings.subscription.price')}>
              {t('settings.subscription.perMonth', {
                amount: amount(subscription.plan.monthlyPrice),
              })}
            </DetailItem>
            <DetailItem label={t('common.status')}>
              <StatusDot tone={STATUS_TONES[subscription.status]}>
                {t(`settings.subscription.status.${subscription.status}`)}
              </StatusDot>
              <span className="block text-sm text-graphite-600">
                {subscription.paidUntil
                  ? t('settings.subscription.paidUntil', {
                      date: format.date(subscription.paidUntil),
                    })
                  : subscription.trialEndsAt
                    ? t(
                        subscription.status === 'trial'
                          ? 'settings.subscription.until'
                          : 'settings.subscription.trialEndsAt',
                        { date: format.date(subscription.trialEndsAt) },
                      )
                    : t('settings.subscription.noDates')}
              </span>
            </DetailItem>
            {LIMITS.map((what) => (
              <DetailItem key={what} label={t(`settings.subscription.limits.${what}`)}>
                <span className="tabular-nums">
                  {subscription.limits[what] === null
                    ? t('settings.subscription.any')
                    : t('settings.subscription.upTo', { limit: subscription.limits[what] })}
                </span>
              </DetailItem>
            ))}
          </dl>
          {readOnly || subscription.readOnlyFrom ? (
            <p className="text-sm text-graphite-700">
              <span className="font-medium text-ink">
                {readOnly
                  ? t('settings.subscription.readOnlyNow')
                  : t('settings.subscription.readOnlyFrom', {
                      date: format.date(subscription.readOnlyFrom),
                    })}
              </span>{' '}
              {unpaidFrom
                ? t('settings.subscription.countsFrom', { date: format.date(unpaidFrom) })
                : null}
            </p>
          ) : null}
        </FormSection>

        {subscription.bankTransfer ? (
          <BankTransfer
            account={subscription.bankTransfer}
            plans={subscription.plans}
            currentPlanId={subscription.plan.id}
            billing={billing}
            mayChange={mayChange}
          />
        ) : null}
      </div>

      {subscription.transfers.length > 0 ? (
        <Transfers transfers={subscription.transfers} billing={billing} />
      ) : null}

      <Card className="overflow-hidden">
        <CardHeader
          title={t('settings.subscription.plansTitle')}
          hint={
            subscription.bankTransfer
              ? t('settings.subscription.plansByTransfer')
              : t('settings.subscription.plansByAsking')
          }
          divided
        />
        <Table label={t('settings.subscription.plansTitle')}>
          <thead>
            <tr>
              <Th>{t('settings.subscription.plan')}</Th>
              <Th end className="hidden sm:table-cell">
                {t('settings.subscription.monthly')}
              </Th>
              {LIMITS.map((what) => (
                <Th key={what} end className="hidden sm:table-cell">
                  {t(`settings.subscription.limits.${what}`)}
                </Th>
              ))}
              <Th>
                <span className="sr-only">{t('settings.subscription.askFor')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {subscription.plans.map((plan) => {
              const allows = {
                branches: plan.maxBranches ?? t('settings.subscription.any'),
                doctors: plan.maxDoctors ?? t('settings.subscription.any'),
                users: plan.maxUsers ?? t('settings.subscription.any'),
              };
              return (
                <tr key={plan.id} className="last:[&_td]:border-b-0">
                  <Td>
                    <span className="font-medium">{plan.name}</span>
                    <span className="block sm:hidden">
                      {t('settings.subscription.perMonth', { amount: amount(plan.monthlyPrice) })}
                    </span>
                    {plan.description ? (
                      <span className="block text-graphite-600">{plan.description}</span>
                    ) : null}
                    <span className="block text-graphite-500 sm:hidden">
                      {t('settings.subscription.allows', allows)}
                    </span>
                  </Td>
                  <Td end className="hidden whitespace-nowrap sm:table-cell">
                    {amount(plan.monthlyPrice)}
                  </Td>
                  {LIMITS.map((what) => (
                    <Td key={what} end className="hidden whitespace-nowrap sm:table-cell">
                      {allows[what]}
                    </Td>
                  ))}
                  <Td end className="whitespace-nowrap">
                    {plan.isCurrent ? (
                      <span className="text-graphite-600">
                        {t('settings.subscription.current')}
                      </span>
                    ) : subscription.request?.planId === plan.id ? (
                      <span className="text-graphite-600">
                        {t('settings.subscription.askedAlready')}
                      </span>
                    ) : mayChange ? (
                      <Button
                        size="sm"
                        variant="quiet"
                        className="-my-1.5 -me-3 pointer-coarse:-my-2.5"
                        onClick={() => setChoosing(plan)}
                      >
                        {t('settings.subscription.askFor')}
                      </Button>
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      {subscription.history.length > 0 ? (
        <Card className="overflow-hidden">
          <CardHeader title={t('settings.subscription.historyTitle')} divided />
          <Table label={t('settings.subscription.historyTitle')}>
            <thead>
              <tr>
                <Th>{t('settings.subscription.askedOn')}</Th>
                <Th>{t('settings.subscription.change')}</Th>
                <Th>{t('common.status')}</Th>
                <Th className="hidden md:table-cell">{t('settings.subscription.answer')}</Th>
              </tr>
            </thead>
            <tbody>
              {subscription.history.map((request) => (
                <tr key={request.id} className="last:[&_td]:border-b-0">
                  <Td className="whitespace-nowrap tabular-nums">{format.date(request.askedAt)}</Td>
                  <Td>
                    {t('settings.subscription.askedFor', {
                      from: request.fromPlanName,
                      to: request.planName,
                    })}
                    {request.decision ? (
                      <span className="block text-graphite-600 md:hidden">{request.decision}</span>
                    ) : null}
                  </Td>
                  <Td>
                    <StatusDot tone={REQUEST_TONES[request.status]}>
                      {t(`settings.subscription.requestStatus.${request.status}`)}
                    </StatusDot>
                  </Td>
                  <Td className="hidden text-graphite-600 md:table-cell">{request.decision}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      {subscription.contact ? (
        <p className="text-sm text-graphite-600">
          {t('settings.subscription.helpBody', { contact: subscription.contact })}
        </p>
      ) : null}

      {choosing ? (
        <Dialog
          title={t('settings.subscription.askTitle', { plan: choosing.name })}
          description={t('settings.subscription.askBody', {
            plan: choosing.name,
            amount: amount(choosing.monthlyPrice),
          })}
          onClose={stopAsking}
          footer={
            <>
              <Button onClick={stopAsking} disabled={ask.isPending}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" form={askForm} variant="primary" busy={ask.isPending}>
                {t('settings.subscription.askFor')}
              </Button>
            </>
          }
        >
          <form
            id={askForm}
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ask.isPending) void move(choosing);
            }}
          >
            {subscription.request ? (
              <p className="text-base text-graphite-700">
                {t('settings.subscription.askReplaces', { plan: subscription.request.planName })}
              </p>
            ) : null}
            <Field label={t('settings.subscription.noteLabel')}>
              <Textarea rows={3} maxLength={500} value={note} onChange={setNote} />
            </Field>
          </form>
        </Dialog>
      ) : null}

      {withdrawing ? (
        <ConfirmDialog
          title={t('settings.subscription.withdrawTitle', { plan: withdrawing.planName })}
          description={t('settings.subscription.withdrawBody')}
          confirmLabel={t('settings.subscription.withdraw')}
          dismissLabel={t('settings.subscription.keepRequest')}
          // It can be asked for again at any time.
          destructive={false}
          pending={withdraw.isPending}
          onClose={() => setWithdrawing(null)}
          onConfirm={async () => {
            try {
              await withdraw.mutateAsync(withdrawing.id);
              toast.success(t('settings.subscription.withdrawn'));
              setWithdrawing(null);
            } catch (caught) {
              report(caught);
            }
          }}
        />
      ) : null}
    </div>
  );
}
