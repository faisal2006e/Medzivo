import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { errorMessage, toApiError } from '@/api/client';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { StatusDot, type Tone } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { DetailRow } from '@/components/ui/DetailItem';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { PageHeader } from '@/components/ui/PageHeader';
import { ReasonDialog } from '@/components/ui/ReasonDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusMessage } from '@/components/ui/StatusMessage';
import { Table, Td, Th } from '@/components/ui/Table';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/toast';
import { ErrorCode } from '@/types/envelope';
import { useFormat } from '@/utils/format';
import { platformApi, platformKeys } from '../api';
import { ActivityTable } from '../components/ActivityTable';
import {
  ClinicStatusBadge,
  SignInDetails,
  daysBetween,
  limitsLine,
  paymentMethodLabel,
  sentence,
} from '../components/PlatformBits';
import {
  EditClinicDialog,
  ExtendTrialDialog,
  RecordPaymentDialog,
} from '../components/ClinicDialogs';
import { SupportLinkDialog, SupportVisits, supportKey } from '../components/ClinicSupport';
import { TransferReview } from '../components/TransferReview';
import type {
  PlanRequestDto,
  PaymentDto,
  PaymentResult,
  ClinicAdminPasswordReset,
  ClinicDto,
  SupportSessionLink,
} from '../types';

const TABS = ['overview', 'billing', 'usage', 'activity', 'support'];

type DialogKind =
  'edit' | 'suspend' | 'resume' | 'cancel' | 'extend' | 'payment' | 'resetAdmin' | 'support';

/**
 * After a change the server answered with the clinic itself: everything that shows it (the lists,
 * the dashboard, its payments and activity) is asked again; the clinic, already current, is not.
 */
function refreshAround(queryClient: QueryClient, clinicId: number) {
  const clinicKey = platformKeys.clinic(clinicId);
  void queryClient.invalidateQueries({
    queryKey: platformKeys.all,
    refetchType: 'active',
    predicate: (query) =>
      query.queryKey.length !== clinicKey.length ||
      query.queryKey.some((part, index) => part !== clinicKey[index]),
  });
}

/** One clinic: what it is, its plan and payments, how much it uses, and what was done to it (docs/20 §8). */
export default function ClinicDetailPage() {
  const { t } = useTranslation();
  const { clinicId: raw } = useParams();
  const clinicId = Number(raw);
  const valid = Number.isInteger(clinicId) && clinicId > 0;
  const clinic = useQuery({
    queryKey: platformKeys.clinic(clinicId),
    queryFn: ({ signal }) => platformApi.clinic(clinicId, signal),
    enabled: valid,
  });

  if (!valid || (clinic.isError && toApiError(clinic.error).code === ErrorCode.NotFound)) {
    return (
      <StatusMessage
        title={t('platform.clinic.notFound')}
        actions={
          <Link to="/clinics" className={buttonClass('primary')}>
            {t('platform.clinic.toClinics')}
          </Link>
        }
      />
    );
  }
  // Only when there is nothing to show: a failed second reading must not close a dialog on the page,
  // least of all one that shows a password once.
  if (clinic.isError && !clinic.data) {
    return (
      <div className="space-y-6">
        <PageHeader
          parent={{ to: '/clinics', label: t('platform.clinics.title') }}
          title={t('platform.clinics.clinic')}
        />
        <ErrorState
          error={clinic.error}
          onRetry={() => void clinic.refetch()}
          retrying={clinic.isFetching}
        />
      </div>
    );
  }
  if (!clinic.data) {
    return (
      <div className="animate-late space-y-6" aria-hidden>
        <Skeleton className="h-12 w-72 max-w-full" />
        <Skeleton className="h-9 w-full" />
        <div className="grid max-w-4xl gap-x-12 gap-y-8 md:grid-cols-2">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      </div>
    );
  }
  return <ClinicDetail key={clinic.data.id} clinic={clinic.data} />;
}

function ClinicDetail({ clinic }: { clinic: ClinicDto }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  // A link may open the page on the tab it is about: `?tab=billing` from a plan request.
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => {
    const asked = params.get('tab') ?? '';
    return TABS.includes(asked) ? asked : 'overview';
  });
  const plans = useQuery({
    queryKey: platformKeys.plans(),
    queryFn: ({ signal }) => platformApi.plans(signal),
  });

  /** The clinic as the server now has it, and everything that shows it (lists, dashboard, activity) again. */
  const settle = (updated: ClinicDto, message: string) => {
    queryClient.setQueryData(platformKeys.clinic(clinic.id), updated);
    refreshAround(queryClient, clinic.id);
    toast.success(message);
    setDialog(null);
  };

  const suspend = useMutation({
    mutationFn: (reason: string) => platformApi.suspendClinic(clinic.id, reason),
    onSuccess: (updated) => settle(updated, t('platform.clinic.suspended')),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => platformApi.cancelClinic(clinic.id, reason),
    onSuccess: (updated) => settle(updated, t('platform.clinic.cancelled')),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const resume = useMutation({
    mutationFn: () => platformApi.resumeClinic(clinic.id),
    onSuccess: (updated) => settle(updated, t('platform.clinic.resumed')),
    onError: (error) => toast.error(errorMessage(error)),
  });
  // The one-time password lives here only while its dialog is open: never cached, never stored.
  const [adminReset, setAdminReset] = useState<ClinicAdminPasswordReset | null>(null);
  const resetAdmin = useMutation({
    mutationFn: () => platformApi.resetClinicAdminPassword(clinic.id),
    onSuccess: (result) => {
      setDialog(null);
      setAdminReset(result);
      void queryClient.invalidateQueries({
        queryKey: [...platformKeys.clinic(clinic.id), 'activity'],
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  // A support visit's link opens the clinic once (docs/27): kept here only while its dialog is open.
  const [supportLink, setSupportLink] = useState<SupportSessionLink | null>(null);
  const startSupport = useMutation({
    mutationFn: (reason: string) => platformApi.startSupportSession(clinic.id, reason),
    onSuccess: (link) => {
      setDialog(null);
      setSupportLink(link);
      void queryClient.invalidateQueries({ queryKey: supportKey(clinic.id) });
      void queryClient.invalidateQueries({
        queryKey: [...platformKeys.clinic(clinic.id), 'activity'],
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const closed = clinic.status === 'suspended' || clinic.status === 'cancelled';
  const menu = [
    // A closed clinic is closed to support too: resume it first.
    ...(closed
      ? []
      : [
          {
            key: 'support',
            label: t('platform.clinic.supportSignIn'),
            onSelect: () => setDialog('support'),
          },
        ]),
    {
      key: 'resetAdmin',
      label: t('platform.clinic.resetAdmin'),
      onSelect: () => setDialog('resetAdmin'),
    },
    ...(clinic.paidUntil === null && !closed
      ? [
          {
            key: 'extend',
            label: t('platform.clinic.extendTrial'),
            onSelect: () => setDialog('extend'),
          },
        ]
      : []),
    closed
      ? {
          key: 'resume',
          label: t('platform.clinic.resume'),
          separated: true,
          onSelect: () => setDialog('resume'),
        }
      : {
          key: 'suspend',
          label: t('platform.clinic.suspend'),
          separated: true,
          onSelect: () => setDialog('suspend'),
        },
    ...(clinic.status === 'cancelled'
      ? []
      : [
          {
            key: 'cancel',
            label: t('platform.clinic.cancel'),
            onSelect: () => setDialog('cancel'),
          },
        ]),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        parent={{ to: '/clinics', label: t('platform.clinics.title') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {/* The space is for whoever hears the title: it would run into the badge. */}
            {clinic.name} <ClinicStatusBadge status={clinic.status} />
          </span>
        }
        subtitle={
          <a
            href={clinic.address}
            target="_blank"
            rel="noreferrer"
            className="text-pen-700 hover:underline pointer-coarse:inline-block pointer-coarse:py-2.5"
          >
            {clinic.address}
          </a>
        }
        actions={
          <>
            <div className="max-sm:order-last">
              <ActionMenu label={t('platform.clinic.moreActions')} items={menu} />
            </div>
            <Button size="sm" onClick={() => setDialog('edit')}>
              {t('platform.clinic.edit')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => setDialog('payment')}>
              {t('platform.clinic.recordPayment')}
            </Button>
          </>
        }
      />

      {closed ? (
        <Notice
          tone={clinic.status === 'suspended' ? 'flag' : 'neutral'}
          title={t(
            clinic.status === 'suspended'
              ? 'platform.clinic.suspendedNotice'
              : 'platform.clinic.cancelledNotice',
          )}
        >
          {clinic.statusReason}
        </Notice>
      ) : clinic.statusReason ? (
        <p className="text-sm text-graphite-600">{clinic.statusReason}</p>
      ) : null}

      <Tabs
        label={clinic.name}
        value={tab}
        onChange={setTab}
        items={[
          {
            id: 'overview',
            label: t('platform.clinic.overview'),
            content: <Overview clinic={clinic} />,
          },
          {
            id: 'billing',
            label: t('platform.clinic.billing'),
            content: (
              <div className="space-y-6">
                <PlanRequests clinic={clinic} />
                <TransferReview clinicId={clinic.id} />
                <Payments clinic={clinic} />
              </div>
            ),
          },
          { id: 'usage', label: t('platform.clinic.usage'), content: <Usage clinic={clinic} /> },
          {
            id: 'activity',
            label: t('platform.clinic.activity'),
            content: <ClinicActivity clinicId={clinic.id} />,
          },
          {
            id: 'support',
            label: t('platform.clinic.support'),
            content: (
              <SupportVisits
                clinicId={clinic.id}
                onStart={closed ? undefined : () => setDialog('support')}
              />
            ),
          },
        ]}
      />

      {dialog === 'edit' ? (
        <EditClinicDialog
          clinic={clinic}
          plans={plans.data ?? []}
          onClose={() => setDialog(null)}
          onSave={async (body) =>
            settle(await platformApi.updateClinic(clinic.id, body), t('platform.clinic.saved'))
          }
        />
      ) : null}
      {dialog === 'extend' ? (
        <ExtendTrialDialog
          onClose={() => setDialog(null)}
          onExtend={async (days) =>
            settle(
              await platformApi.extendTrial(clinic.id, days),
              t('platform.clinic.trialExtended'),
            )
          }
        />
      ) : null}
      {dialog === 'payment' ? (
        <RecordPaymentDialog
          clinic={clinic}
          onClose={() => setDialog(null)}
          onRecord={async (body) => {
            const result: PaymentResult = await platformApi.recordPayment(clinic.id, body);
            settle(result.clinic, t('platform.clinic.paymentRecorded'));
            setTab('billing');
          }}
        />
      ) : null}
      {dialog === 'suspend' ? (
        <ReasonDialog
          title={t('platform.clinic.suspendTitle', { name: clinic.name })}
          description={t('platform.clinic.suspendBody')}
          label={t('platform.clinic.reasonLabel')}
          confirmLabel={t('platform.clinic.suspend')}
          maxLength={500}
          pending={suspend.isPending}
          onConfirm={(reason) => suspend.mutate(reason)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <ReasonDialog
          title={t('platform.clinic.cancelTitle', { name: clinic.name })}
          description={t('platform.clinic.cancelBody')}
          label={t('platform.clinic.reasonLabel')}
          confirmLabel={t('platform.clinic.cancel')}
          dismissLabel={t('platform.clinic.cancelKeep')}
          maxLength={500}
          pending={cancel.isPending}
          onConfirm={(reason) => cancel.mutate(reason)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'resume' ? (
        <ConfirmDialog
          title={t('platform.clinic.resumeTitle', { name: clinic.name })}
          description={t('platform.clinic.resumeBody')}
          confirmLabel={t('platform.clinic.resume')}
          destructive={false}
          pending={resume.isPending}
          onConfirm={() => resume.mutate()}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'support' ? (
        <ReasonDialog
          title={t('platform.clinic.supportTitle', { name: clinic.name })}
          description={t('platform.clinic.supportBody')}
          label={t('platform.clinic.supportReason')}
          hint={t('platform.clinic.supportReasonPlaceholder')}
          confirmLabel={t('platform.clinic.supportStart')}
          minLength={{ length: 10, message: t('platform.clinic.supportReasonShort') }}
          maxLength={500}
          pending={startSupport.isPending}
          onConfirm={(reason) => startSupport.mutate(reason)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {supportLink ? (
        <SupportLinkDialog
          link={supportLink}
          clinicName={clinic.name}
          onClose={() => {
            setSupportLink(null);
            setTab('support');
          }}
        />
      ) : null}
      {dialog === 'resetAdmin' ? (
        <ConfirmDialog
          title={t('platform.clinic.resetAdminTitle', { name: clinic.name })}
          description={t('platform.clinic.resetAdminBody')}
          confirmLabel={t('platform.clinic.resetAdminConfirm')}
          destructive={false}
          pending={resetAdmin.isPending}
          onConfirm={() => resetAdmin.mutate()}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {adminReset ? (
        <Dialog
          title={t('platform.clinic.resetAdminDoneTitle', { name: clinic.name })}
          description={t('platform.clinic.resetAdminDoneBody')}
          onClose={() => setAdminReset(null)}
          dismissOnBackdrop={false}
          footer={<Button onClick={() => setAdminReset(null)}>{t('common.close')}</Button>}
        >
          <SignInDetails
            items={[
              {
                label: t('platform.newClinic.doneAddress'),
                value: adminReset.address,
                href: adminReset.address,
              },
              { label: t('platform.newClinic.doneUsername'), value: adminReset.username },
              {
                label: t('platform.newClinic.donePassword'),
                value: adminReset.oneTimePassword,
                secret: true,
              },
            ]}
          />
        </Dialog>
      ) : null}
    </div>
  );
}

function Overview({ clinic }: { clinic: ClinicDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const closed = clinic.status === 'suspended' || clinic.status === 'cancelled';
  const { branches, doctors, users } = clinic.limitOverrides;

  /** The day, and how near it is while it still counts. */
  const until = (day: string, counts: boolean) => {
    const left = daysBetween(format.today(), day);
    if (!counts || closed || left < 0) return format.date(day);
    return (
      <>
        {format.date(day)}
        <span className={left <= 7 ? 'text-flag-700' : 'text-graphite-500'}>
          {', '}
          {left === 0
            ? t('platform.clinic.lastDay')
            : t('platform.clinic.daysLeft', { count: left })}
        </span>
      </>
    );
  };

  return (
    <div className="grid max-w-4xl gap-x-12 gap-y-7 md:grid-cols-2">
      <Facts title={t('platform.clinic.subscription')}>
        <DetailRow label={t('platform.clinic.plan')}>{clinic.planName}</DetailRow>
        <DetailRow label={t('platform.clinic.price')}>
          {format.money(clinic.monthlyPrice)}
        </DetailRow>
        {clinic.trialEndsAt ? (
          <DetailRow label={t('platform.clinic.trialEnds')}>
            {until(clinic.trialEndsAt, clinic.paidUntil === null)}
          </DetailRow>
        ) : null}
        {clinic.paidUntil ? (
          <DetailRow label={t('platform.clinic.paidUntil')}>
            {until(clinic.paidUntil, true)}
          </DetailRow>
        ) : null}
        {clinic.pastDueSince ? (
          <DetailRow label={t('platform.clinic.pastDueSince')}>
            <span className="text-flag-700">{format.date(clinic.pastDueSince)}</span>
          </DetailRow>
        ) : null}
        {clinic.readOnlyFrom ? (
          <DetailRow label={t('platform.clinic.readOnlyFrom')}>
            <span className={clinic.status === 'readOnly' ? 'text-strike-700' : undefined}>
              {format.date(clinic.readOnlyFrom)}
            </span>
          </DetailRow>
        ) : null}
        <DetailRow label={t('platform.clinic.limits')}>
          {sentence(
            limitsLine(t, clinic.limits, {
              branches: branches != null,
              doctors: doctors != null,
              users: users != null,
            }),
          )}
          {branches != null || doctors != null || users != null ? (
            <span className="mt-1 block text-xs text-graphite-500">
              {t('platform.clinic.overrideNote')}
            </span>
          ) : null}
        </DetailRow>
      </Facts>
      <div className="space-y-7">
        <Facts title={t('platform.clinic.contact')}>
          {clinic.contactName ? (
            <DetailRow label={t('platform.clinic.contactName')}>{clinic.contactName}</DetailRow>
          ) : null}
          {clinic.contactEmail ? (
            <DetailRow label={t('platform.clinic.contactEmail')}>
              <a href={`mailto:${clinic.contactEmail}`} className="text-pen-700 hover:underline">
                {clinic.contactEmail}
              </a>
            </DetailRow>
          ) : null}
          {clinic.contactPhone ? (
            <DetailRow label={t('platform.clinic.contactPhone')}>
              <a href={`tel:${clinic.contactPhone}`} className="text-pen-700 hover:underline">
                {clinic.contactPhone}
              </a>
            </DetailRow>
          ) : null}
          <DetailRow label={t('platform.clinic.created')}>
            {format.dateTime(clinic.createdAt)}
          </DetailRow>
          <DetailRow label={t('platform.clinic.database')}>
            <code className="font-mono text-sm">{clinic.databaseName}</code>
          </DetailRow>
        </Facts>
        {clinic.notes ? (
          <div>
            <h2 className="mb-1.5 text-base font-semibold text-ink">
              {t('platform.clinic.notes')}
            </h2>
            <p className="text-sm whitespace-pre-line text-graphite-800">{clinic.notes}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Facts about one thing, under what they are about. */
function Facts({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 text-base font-semibold text-ink">{title}</h2>
      <dl className="divide-y divide-rule-subtle border-y border-rule">{children}</dl>
    </section>
  );
}

/** What the clinic has paid Medzivo. One is added with "Record payment" at the top of the page. */
function Payments({ clinic }: { clinic: ClinicDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [voiding, setVoiding] = useState<PaymentDto | null>(null);
  const payments = useQuery({
    queryKey: [...platformKeys.clinic(clinic.id), 'payments'],
    queryFn: ({ signal }) => platformApi.payments(clinic.id, signal),
  });
  const voidPayment = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: number; reason: string }) =>
      platformApi.voidPayment(clinic.id, paymentId, reason),
    onSuccess: (result) => {
      queryClient.setQueryData(platformKeys.clinic(clinic.id), result.clinic);
      refreshAround(queryClient, clinic.id);
      toast.success(t('platform.clinic.paymentVoided'));
      setVoiding(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t('platform.clinic.payments')}
        hint={
          clinic.paidUntil
            ? t('platform.clinic.paidUntilDate', { date: format.date(clinic.paidUntil) })
            : undefined
        }
        divided
      />
      {payments.isError ? (
        <ErrorState
          error={payments.error}
          onRetry={() => void payments.refetch()}
          retrying={payments.isFetching}
        />
      ) : !payments.data ? (
        <div className="animate-late space-y-2 p-4" aria-hidden>
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : payments.data.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">{t('platform.clinic.noPayments')}</p>
      ) : (
        <Table label={t('platform.clinic.payments')} minWidth="md:min-w-[40rem]">
          <thead>
            <tr>
              <Th>{t('platform.clinic.paidOn')}</Th>
              <Th end>{t('platform.clinic.amount')}</Th>
              <Th end className="max-md:hidden">
                {t('platform.clinic.months')}
              </Th>
              <Th className="max-md:hidden">{t('platform.clinic.paidUntilAfter')}</Th>
              <Th className="max-md:hidden">{t('platform.clinic.method')}</Th>
              <Th className="max-md:hidden">{t('platform.clinic.recordedBy')}</Th>
              <Th>
                <span className="sr-only">{t('platform.actionsColumn')}</span>
              </Th>
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>td]:border-b-0">
            {payments.data.map((payment) => {
              const voided = payment.voidedAt !== null;
              const why = payment.voidReason
                ? t('platform.clinic.voidedBecause', { reason: payment.voidReason })
                : t('platform.clinic.voided');
              return (
                <tr key={payment.id} className={voided ? 'text-graphite-500' : undefined}>
                  <Td className="md:whitespace-nowrap">
                    {format.date(payment.paidOn)}
                    {/* Narrow, the rest of the row stands under its date. */}
                    <span className="mt-0.5 block text-xs text-graphite-500 md:hidden">
                      <span className="block">
                        {t('platform.clinic.monthsUntil', {
                          count: payment.months,
                          date: format.date(payment.paidUntilAfter),
                        })}
                      </span>
                      <span className="block">
                        {[paymentMethodLabel(t, payment.method), payment.reference, payment.note]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                      <span className="block wrap-anywhere">{payment.recordedBy}</span>
                      <span className="block">{format.dateTime(payment.recordedAt)}</span>
                      {voided ? <span className="block text-graphite-800">{why}</span> : null}
                    </span>
                  </Td>
                  <Td
                    end
                    className={`whitespace-nowrap ${voided ? 'line-through' : 'font-medium'}`}
                  >
                    {format.money(payment.amount)}
                  </Td>
                  <Td end className="max-md:hidden">
                    {payment.months}
                  </Td>
                  <Td className={`whitespace-nowrap max-md:hidden ${voided ? 'line-through' : ''}`}>
                    {format.date(payment.paidUntilAfter)}
                  </Td>
                  <Td className="break-words max-md:hidden">
                    {paymentMethodLabel(t, payment.method)}
                    {payment.reference ? (
                      <span className="block text-graphite-600">{payment.reference}</span>
                    ) : null}
                    {payment.note ? (
                      <span className="block text-xs text-graphite-500">{payment.note}</span>
                    ) : null}
                    {voided ? <span className="block text-xs text-graphite-800">{why}</span> : null}
                  </Td>
                  <Td className="max-md:hidden">
                    {payment.recordedBy}
                    <span className="block text-xs whitespace-nowrap text-graphite-500">
                      {format.dateTime(payment.recordedAt)}
                    </span>
                  </Td>
                  <Td end className="w-px">
                    {voided ? null : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="-my-1.5"
                        onClick={() => setVoiding(payment)}
                      >
                        {t('platform.clinic.void')}
                      </Button>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {voiding ? (
        <ReasonDialog
          title={t('platform.clinic.voidTitle')}
          description={`${format.money(voiding.amount)}, ${format.date(voiding.paidOn)}`}
          label={t('platform.clinic.reasonLabel')}
          note={t('platform.clinic.voidBody')}
          confirmLabel={t('platform.clinic.void')}
          destructive
          maxLength={500}
          pending={voidPayment.isPending}
          onConfirm={(reason) => voidPayment.mutate({ paymentId: voiding.id, reason })}
          onClose={() => setVoiding(null)}
        />
      ) : null}
    </Card>
  );
}

function Usage({ clinic }: { clinic: ClinicDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const usage = useQuery({
    queryKey: [...platformKeys.clinic(clinic.id), 'usage'],
    queryFn: ({ signal }) => platformApi.usage(clinic.id, signal),
  });
  if (usage.isError) {
    return (
      <ErrorState
        error={usage.error}
        onRetry={() => void usage.refetch()}
        retrying={usage.isFetching}
      />
    );
  }
  if (!usage.data) {
    return (
      <div className="animate-late grid max-w-4xl gap-x-12 gap-y-7 md:grid-cols-2" aria-hidden>
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    );
  }
  const count = (value: number) => format.number(value, { decimals: 0 });
  /** "3 of 4" against a limit; at the limit the next one will be refused (409 PLAN_LIMIT). */
  const against = (used: number, limit: number | null) =>
    limit == null ? (
      count(used)
    ) : (
      <>
        {t('platform.clinic.ofLimit', { used: count(used), limit: count(limit) })}
        {used >= limit ? (
          <span className="ms-3 text-flag-700">{t('platform.clinic.limitReached')}</span>
        ) : null}
      </>
    );
  return (
    <div className="grid max-w-4xl items-start gap-x-12 gap-y-7 md:grid-cols-2">
      <Facts title={t('platform.clinic.limits')}>
        <DetailRow label={t('platform.clinic.branches')}>
          {against(usage.data.branches, clinic.limits.branches)}
        </DetailRow>
        <DetailRow label={t('platform.clinic.doctors')}>
          {against(usage.data.doctors, clinic.limits.doctors)}
        </DetailRow>
        <DetailRow label={t('platform.clinic.users')}>
          {against(usage.data.users, clinic.limits.users)}
        </DetailRow>
      </Facts>
      <Facts title={t('platform.clinic.inUse')}>
        <DetailRow label={t('platform.clinic.patients')}>{count(usage.data.patients)}</DetailRow>
        <DetailRow label={t('platform.clinic.consultations30')}>
          {count(usage.data.consultationsLast30Days)}
        </DetailRow>
        <DetailRow label={t('platform.clinic.lastConsultation')}>
          {usage.data.lastConsultationAt
            ? format.date(usage.data.lastConsultationAt)
            : t('platform.clinic.never')}
        </DetailRow>
        <DetailRow label={t('platform.clinic.dbSize')}>
          {t('platform.clinic.dbSizeValue', { size: usage.data.databaseSizeMb })}
        </DetailRow>
      </Facts>
    </div>
  );
}

function ClinicActivity({ clinicId }: { clinicId: number }) {
  const { t } = useTranslation();
  const activity = useQuery({
    queryKey: [...platformKeys.clinic(clinicId), 'activity'],
    queryFn: ({ signal }) => platformApi.clinicActivity(clinicId, signal),
  });
  return (
    <Card className="overflow-hidden">
      {activity.isError ? (
        <ErrorState
          error={activity.error}
          onRetry={() => void activity.refetch()}
          retrying={activity.isFetching}
        />
      ) : !activity.data ? (
        <div className="animate-late space-y-2 p-4" aria-hidden>
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : activity.data.length === 0 ? (
        <p className="px-5 py-6 text-sm text-graphite-500">{t('platform.clinic.noActivity')}</p>
      ) : (
        <ActivityTable entries={activity.data} showClinic={false} />
      )}
    </Card>
  );
}

/** What each answer is called, by the name the request comes back with. */
const PLAN_REQUEST_STATUS = {
  pending: 'platform.planRequests.status.pending',
  approved: 'platform.planRequests.status.approved',
  refused: 'platform.planRequests.status.refused',
  withdrawn: 'platform.planRequests.status.withdrawn',
} as const;

const PLAN_REQUEST_TONES: Record<PlanRequestDto['status'], Tone> = {
  pending: 'flag',
  approved: 'mark',
  refused: 'neutral',
  withdrawn: 'neutral',
};

/**
 * What the clinic has asked Medzivo to move it to. Saying yes moves it at once, with the
 * plan's limits; saying no goes back to the clinic in Medzivo's own words. What it pays is still a
 * payment, recorded by hand or taken by a payment connector.
 */
function PlanRequests({ clinic }: { clinic: ClinicDto }) {
  const { t } = useTranslation();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [refusing, setRefusing] = useState<PlanRequestDto | null>(null);
  const [approving, setApproving] = useState<PlanRequestDto | null>(null);
  const requests = useQuery({
    queryKey: platformKeys.planRequests(clinic.id),
    queryFn: ({ signal }) => platformApi.planRequests(clinic.id, signal),
  });

  const settle = useMutation({
    mutationFn: ({ request, reason }: { request: PlanRequestDto; reason: string | null }) =>
      reason === null
        ? platformApi.approvePlanRequest(clinic.id, request.id, null)
        : platformApi.refusePlanRequest(clinic.id, request.id, reason),
    onSuccess: async (answered) => {
      refreshAround(queryClient, clinic.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.planRequests(clinic.id) }),
        queryClient.invalidateQueries({ queryKey: platformKeys.planRequests() }),
        queryClient.invalidateQueries({ queryKey: platformKeys.clinic(clinic.id) }),
      ]);
      toast.success(
        answered.status === 'approved'
          ? t('platform.planRequests.approved', { plan: answered.planName })
          : t('platform.planRequests.refused'),
      );
      setRefusing(null);
      setApproving(null);
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      // Somebody else may have answered it meanwhile: the list shows what it is now.
      void queryClient.invalidateQueries({ queryKey: platformKeys.planRequests(clinic.id) });
      void queryClient.invalidateQueries({ queryKey: platformKeys.planRequests() });
      if (toApiError(error).code !== ErrorCode.InvalidState) return;
      setRefusing(null);
      setApproving(null);
    },
  });

  const waiting = requests.data?.find((request) => request.status === 'pending') ?? null;
  const answered = requests.data?.filter((request) => request.status !== 'pending') ?? [];
  if (requests.isError) {
    return (
      <Card className="overflow-hidden">
        <CardHeader title={t('platform.planRequests.title')} divided />
        <ErrorState
          error={requests.error}
          onRetry={() => void requests.refetch()}
          retrying={requests.isFetching}
        />
      </Card>
    );
  }
  if (!requests.data || (waiting === null && answered.length === 0)) return null;

  const wish = (request: PlanRequestDto) =>
    t('platform.planRequests.asked', {
      from: request.fromPlanName,
      to: request.planName,
      price: format.money(request.monthlyPrice),
    });

  return (
    <Card className="overflow-hidden">
      <CardHeader title={t('platform.planRequests.title')} divided />
      {waiting ? (
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-base font-medium text-ink">{wish(waiting)}</p>
            <p className="mt-0.5 text-sm text-graphite-500">
              {t('platform.planRequests.askedBy', {
                name: waiting.askedBy,
                when: format.dateTime(waiting.askedAt),
              })}
            </p>
            {waiting.note ? (
              <p className="mt-1 text-sm text-graphite-800">“{waiting.note}”</p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setRefusing(waiting)}>
              {t('platform.planRequests.refuse')}
            </Button>
            <Button size="sm" onClick={() => setApproving(waiting)}>
              {t('platform.planRequests.approve')}
            </Button>
          </div>
        </div>
      ) : null}
      {answered.length > 0 ? (
        <ul
          className={`divide-y divide-rule-subtle text-sm ${waiting ? 'border-t border-rule' : ''}`}
        >
          {answered.slice(0, 5).map((request) => (
            <li
              key={request.id}
              className="grid items-baseline gap-x-6 px-5 py-2.5 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]"
            >
              <span className="text-graphite-800">{wish(request)}</span>
              <StatusDot tone={PLAN_REQUEST_TONES[request.status]}>
                {t(PLAN_REQUEST_STATUS[request.status])}
              </StatusDot>
              <span className="text-graphite-600">{request.decision}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {approving ? (
        <ConfirmDialog
          title={t('platform.planRequests.approveTitle', { plan: approving.planName })}
          description={t('platform.planRequests.approveBody', {
            name: clinic.name,
            plan: approving.planName,
          })}
          confirmLabel={t('platform.planRequests.approve')}
          destructive={false}
          pending={settle.isPending}
          onClose={() => setApproving(null)}
          onConfirm={() => settle.mutate({ request: approving, reason: null })}
        />
      ) : null}
      {refusing ? (
        <ReasonDialog
          title={t('platform.planRequests.refuseTitle', { plan: refusing.planName })}
          description={t('platform.planRequests.refuseBody')}
          label={t('platform.planRequests.reason')}
          confirmLabel={t('platform.planRequests.refuse')}
          pending={settle.isPending}
          maxLength={500}
          onClose={() => setRefusing(null)}
          onConfirm={(reason) => settle.mutate({ request: refusing, reason })}
        />
      ) : null}
    </Card>
  );
}
